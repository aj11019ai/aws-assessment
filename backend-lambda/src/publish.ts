import { ApiGatewayManagementApiClient, PostToConnectionCommand } from "@aws-sdk/client-apigatewaymanagementapi";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { graphql } from "graphql";
import { log } from "./log";
import { schema } from "./schema";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TOPIC = "itemCreated";

export interface ItemDto {
  id: string;
  title: string;
  description: string | null;
  createdAt: string;
}

// Push a new item to every WebSocket client that subscribed to `itemCreated`.
export async function publishItemCreated(item: ItemDto): Promise<void> {
  const endpoint = process.env.WS_ENDPOINT;
  if (!endpoint) return;
  const api = new ApiGatewayManagementApiClient({ endpoint });

  const subs = await ddb.send(
    new QueryCommand({
      TableName: process.env.TABLE_NAME,
      IndexName: "topic-index",
      KeyConditionExpression: "#t = :t",
      ExpressionAttributeNames: { "#t": "topic" },
      ExpressionAttributeValues: { ":t": TOPIC },
    }),
  );

  await Promise.allSettled(
    (subs.Items ?? []).map(async (sub) => {
      // Run the client's own subscription document so each client receives only the fields it asked for
      const payload = await graphql({ schema, source: sub.subQuery, rootValue: { itemCreated: () => item } });
      try {
        await api.send(
          new PostToConnectionCommand({
            ConnectionId: sub.connectionId,
            Data: Buffer.from(JSON.stringify({ type: "next", id: sub.subId, payload })),
          }),
        );
      } catch (err: any) {
        if (err?.name === "GoneException") {
          await ddb.send(new DeleteCommand({ TableName: process.env.TABLE_NAME, Key: { connectionId: sub.connectionId } }));
        } else {
          log("warn", "ws_publish_failed", { connectionId: sub.connectionId, error: String(err) });
        }
      }
    }),
  );
}
