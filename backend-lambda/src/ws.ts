import { ApiGatewayManagementApiClient, PostToConnectionCommand } from "@aws-sdk/client-apigatewaymanagementapi";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyResultV2, APIGatewayProxyWebsocketEventV2 } from "aws-lambda";
import { Kind, parse, validate } from "graphql";
import { log } from "./log";
import { schema } from "./schema";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = process.env.TABLE_NAME;

// Simplified subscription protocol over API Gateway WebSocket:
//   client -> { "type": "subscribe", "id": "1", "query": "subscription { itemCreated { id title } }" }
//   server -> { "type": "ack", "id": "1" }   then   { "type": "next", "id": "1", "payload": { "data": ... } }
export const handler = async (event: APIGatewayProxyWebsocketEventV2): Promise<APIGatewayProxyResultV2> => {
  const { routeKey, connectionId, domainName, stage } = event.requestContext;

  if (routeKey === "$connect") {
    // expiresAt is a DynamoDB TTL so abandoned connections clean themselves up
    await ddb.send(new PutCommand({ TableName, Item: { connectionId, expiresAt: Math.floor(Date.now() / 1000) + 7200 } }));
    return { statusCode: 200 };
  }
  if (routeKey === "$disconnect") {
    await ddb.send(new DeleteCommand({ TableName, Key: { connectionId } }));
    return { statusCode: 200 };
  }

  const api = new ApiGatewayManagementApiClient({ endpoint: `https://${domainName}/${stage}` });
  const send = (data: unknown) =>
    api.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(data)) }));

  let msg: any;
  try {
    msg = JSON.parse(event.body ?? "{}");
  } catch {
    await send({ type: "error", message: "Body must be JSON" });
    return { statusCode: 200 };
  }

  if (msg.type === "ping") {
    await send({ type: "pong" });
    return { statusCode: 200 };
  }

  if (msg.type === "subscribe" && typeof msg.query === "string" && msg.query.length < 5000) {
    try {
      const doc = parse(msg.query);
      const errors = validate(schema, doc);
      const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
      const field = op?.kind === Kind.OPERATION_DEFINITION ? op.selectionSet.selections[0] : undefined;
      if (errors.length || op?.kind !== Kind.OPERATION_DEFINITION || op.operation !== "subscription" || field?.kind !== Kind.FIELD || field.name.value !== "itemCreated") {
        await send({ type: "error", id: msg.id, message: errors[0]?.message ?? "Only the 'itemCreated' subscription is supported" });
        return { statusCode: 200 };
      }
      await ddb.send(
        new UpdateCommand({
          TableName,
          Key: { connectionId },
          UpdateExpression: "SET #t = :t, subQuery = :q, subId = :i",
          ExpressionAttributeNames: { "#t": "topic" },
          ExpressionAttributeValues: { ":t": "itemCreated", ":q": msg.query, ":i": String(msg.id ?? "1") },
        }),
      );
      await send({ type: "ack", id: msg.id });
    } catch (err) {
      log("error", "subscribe_failed", { error: String(err) });
      await send({ type: "error", id: msg.id, message: "Invalid subscription" });
    }
    return { statusCode: 200 };
  }

  await send({ type: "error", message: "Unknown message. Send {type:'subscribe', id, query}." });
  return { statusCode: 200 };
};
