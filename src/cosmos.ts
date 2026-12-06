import { CosmosClient } from "@azure/cosmos";

const client = new CosmosClient(process.env.COSMOS_CONNECTION_STRING!);

export const ordersContainer = client
  .database(process.env.COSMOS_DATABASE || "bestbuy")
  .container(process.env.COSMOS_CONTAINER || "orders");
