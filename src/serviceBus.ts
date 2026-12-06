import { ServiceBusClient } from "@azure/service-bus";

const sbClient = new ServiceBusClient(
  process.env.SERVICEBUS_CONNECTION_STRING!,
);
const sender = sbClient.createSender(process.env.SERVICEBUS_QUEUE || "orders");

export async function sendOrder(order: unknown): Promise<void> {
  await sender.sendMessages({ body: order, contentType: "application/json" });
}
