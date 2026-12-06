import "dotenv/config";
import express from "express";
import cors from "cors";
import { randomUUID } from "crypto";
import { ordersContainer } from "./cosmos";
import { sendOrder } from "./serviceBus";

const app = express();
app.use(cors());
app.use(express.json());

// ---------- Health check (used by Kubernetes probes) ----------
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// ---------- Place an order (called by store-front) ----------
app.post("/api/orders", async (req, res) => {
  const { customerName, items } = req.body;

  // 1. Validate the request body
  if (!customerName || !Array.isArray(items) || items.length === 0) {
    return res
      .status(400)
      .json({ error: "customerName and items are required" });
  }

  // 2. Validate each item. Like the original Pet Store, prices come from the client.
  const orderItems = [];
  for (const item of items) {
    const productId = Number(item.productId);
    const price = Number(item.price);
    const quantity = Number(item.quantity);
    if (
      !productId ||
      !item.name ||
      !(price > 0) ||
      !Number.isInteger(quantity) ||
      quantity <= 0
    ) {
      return res
        .status(400)
        .json({ error: `Invalid item: ${JSON.stringify(item)}` });
    }
    orderItems.push({ productId, name: item.name, price, quantity });
  }

  const total =
    Math.round(
      orderItems.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100,
    ) / 100;

  const order = {
    id: randomUUID(),
    customerName,
    items: orderItems,
    total,
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  // 3. Save the order to Cosmos DB first, so it is never lost
  try {
    await ordersContainer.items.create(order);
  } catch (err) {
    console.error("Failed to save order:", err);
    return res.status(500).json({ error: "Failed to save order" });
  }

  // 4. Then publish it to Service Bus for makeline-service
  try {
    await sendOrder(order);
  } catch (err) {
    // The order is already saved as "pending" and can be re-published later
    console.error("Failed to send order to Service Bus:", err);
  }

  res.status(201).json(order);
});

// ---------- List orders (called by store-admin), optional ?status= filter ----------
app.get("/api/orders", async (req, res) => {
  const status = req.query.status as string | undefined;
  const querySpec = status
    ? {
        query:
          "SELECT * FROM c WHERE c.status = @status ORDER BY c.createdAt DESC",
        parameters: [{ name: "@status", value: status }],
      }
    : { query: "SELECT * FROM c ORDER BY c.createdAt DESC" };

  try {
    const { resources } = await ordersContainer.items
      .query(querySpec)
      .fetchAll();
    res.json(resources);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to list orders" });
  }
});

// ---------- Get one order (customer checks the status) ----------
app.get("/api/orders/:id", async (req, res) => {
  try {
    const { resource } = await ordersContainer
      .item(req.params.id, req.params.id)
      .read();
    if (!resource) return res.status(404).json({ error: "Order not found" });
    res.json(resource);
  } catch (err: any) {
    if (err.code === 404)
      return res.status(404).json({ error: "Order not found" });
    console.error(err);
    res.status(500).json({ error: "Failed to read order" });
  }
});

// ---------- Fulfill an order (employee clicks "Complete" in store-admin) ----------
app.patch("/api/orders/:id", async (req, res) => {
  if (req.body.status !== "fulfilled") {
    return res
      .status(400)
      .json({ error: "Only status 'fulfilled' is allowed" });
  }

  const item = ordersContainer.item(req.params.id, req.params.id);

  try {
    const { resource: order } = await item.read();
    if (!order) return res.status(404).json({ error: "Order not found" });

    // Status only moves forward: a fulfilled order cannot be changed again
    if (order.status === "fulfilled") {
      return res.status(409).json({ error: "Order already fulfilled" });
    }

    order.status = "fulfilled";
    order.fulfilledAt = new Date().toISOString();

    // Optimistic concurrency: only write if nobody changed the order since we read it
    const { resource: updated } = await item.replace(order, {
      accessCondition: { type: "IfMatch", condition: order._etag },
    });
    res.json(updated);
  } catch (err: any) {
    if (err.code === 404)
      return res.status(404).json({ error: "Order not found" });
    if (err.code === 412) {
      return res
        .status(409)
        .json({ error: "Order was changed by someone else, please refresh" });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to update order" });
  }
});

// ---------- Start the server ----------
const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`order-service listening on port ${port}`);
});
