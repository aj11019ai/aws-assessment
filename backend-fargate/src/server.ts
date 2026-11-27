import http from "node:http";
import { buildSchema, graphql } from "graphql";
import { query } from "./db";

const schema = buildSchema(`
  type Stats { totalItems: Int!  latestItemAt: String  generatedAt: String! }
  type Query { health: String!  stats: Stats! }
`);

const rootValue = {
  health: () => "ok",
  stats: async () => {
    const { rows } = await query("select count(*)::int as total, max(created_at) as latest from items");
    return {
      totalItems: rows[0].total,
      latestItemAt: rows[0].latest ? new Date(rows[0].latest).toISOString() : null,
      generatedAt: new Date().toISOString(),
    };
  },
};

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export function createServer(): http.Server {
  return http.createServer(async (req, res) => {
    // Shallow liveness check for the ALB: a database blip must not make ECS kill healthy tasks
    if (req.url === "/health") return json(res, 200, { status: "ok" });

    if (req.url === "/graphql" && req.method === "POST") {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 100_000) return json(res, 413, { errors: [{ message: "Body too large" }] });
      }
      try {
        const { query: source, variables, operationName } = JSON.parse(raw || "{}");
        if (typeof source !== "string") return json(res, 400, { errors: [{ message: "'query' is required" }] });
        const result = await graphql({ schema, source, variableValues: variables, operationName, rootValue });
        if (result.errors) console.log(JSON.stringify({ level: "warn", msg: "graphql_errors", errors: result.errors.map((e) => e.message) }));
        return json(res, 200, result);
      } catch {
        return json(res, 400, { errors: [{ message: "Invalid JSON body" }] });
      }
    }
    return json(res, 404, { errors: [{ message: "Not found" }] });
  });
}
