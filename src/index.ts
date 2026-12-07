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
  const { customerId, items } = req.body;

  // 1. Validate the request body
  if (!customerId || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "customerId and items are required" });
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
    customerId: String(customerId),
    items: orderItems,
    total,
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  // 3. Hand the order to makeline-service through Service Bus.
  //    makeline-service saves it to Cosmos DB when it picks it up.
  try {
    await sendOrder(order);
  } catch (err) {
    console.error("Failed to send order to Service Bus:", err);
    return res
      .status(503)
      .json({ error: "Order queue unavailable, please try again" });
  }

  // 202 Accepted: the order is queued (pending) and will be processed shortly
  res.status(202).json(order);
});

// ---------- Get one order (customer checks the status, read only) ----------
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

// ---------- Start the server ----------
const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`order-service listening on port ${port}`);
});
