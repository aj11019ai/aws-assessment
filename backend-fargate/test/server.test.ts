import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../src/server";

const server = createServer();
let base = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const gql = (query: string) =>
  fetch(`${base}/graphql`, { method: "POST", body: JSON.stringify({ query }) }).then((r) => r.json() as Promise<any>);

describe("private graphql service", () => {
  it("serves /health for the load balancer", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
  });

  it("answers the health query", async () => {
    expect((await gql("{ health }")).data.health).toBe("ok");
  });

  it("rejects malformed requests", async () => {
    const res = await fetch(`${base}/graphql`, { method: "POST", body: "not json" });
    expect(res.status).toBe(400);
  });

  it("returns 404 for unknown paths", async () => {
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });
});
