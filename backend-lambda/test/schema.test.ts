import { graphql, parse, validate } from "graphql";
import { describe, expect, it } from "vitest";
import { schema } from "../src/schema";

describe("schema", () => {
  it("answers a health query", async () => {
    const res = await graphql({ schema, source: "{ health }", rootValue: { health: () => "ok" } });
    expect(res.errors).toBeUndefined();
    expect(res.data).toEqual({ health: "ok" });
  });

  it("rejects unknown fields", () => {
    expect(validate(schema, parse("{ nope }")).length).toBeGreaterThan(0);
  });

  it("validates the subscription document used by the frontend", () => {
    const doc = parse("subscription { itemCreated { id title description createdAt } }");
    expect(validate(schema, doc)).toHaveLength(0);
  });

  it("executes a stored subscription document against a published item (fan-out path)", async () => {
    const item = { id: "1", title: "hello", description: null, createdAt: "2026-01-01T00:00:00.000Z" };
    const res = await graphql({
      schema,
      source: "subscription { itemCreated { id title } }",
      rootValue: { itemCreated: () => item },
    });
    expect(res.errors).toBeUndefined();
    expect(res.data).toEqual({ itemCreated: { id: "1", title: "hello" } });
  });
});
