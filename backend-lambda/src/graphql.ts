import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { graphql } from "graphql";
import { log } from "./log";
import { resolvers } from "./resolvers";
import { schema } from "./schema";

const reply = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// Queries and mutations. Subscriptions are served over WebSocket (see ws.ts).
export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  if (event.requestContext.http.method !== "POST") return reply(405, { errors: [{ message: "Use POST" }] });

  let body: any;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body ?? "{}";
    body = JSON.parse(raw);
  } catch {
    return reply(400, { errors: [{ message: "Body must be JSON" }] });
  }
  if (typeof body.query !== "string" || body.query.length > 10_000) {
    return reply(400, { errors: [{ message: "A 'query' string (max 10k chars) is required" }] });
  }

  const started = Date.now();
  const result = await graphql({
    schema,
    source: body.query,
    variableValues: body.variables,
    operationName: body.operationName,
    rootValue: resolvers,
  });

  log(result.errors ? "warn" : "info", "graphql_request", {
    operation: body.operationName ?? null,
    ms: Date.now() - started,
    errors: result.errors?.map((e) => e.message),
  });
  return reply(200, result);
};
