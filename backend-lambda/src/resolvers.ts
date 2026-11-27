import { GraphQLError } from "graphql";
import { query } from "./db";
import { fetchStats } from "./internal";
import { log } from "./log";
import { publishItemCreated, type ItemDto } from "./publish";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toItem = (r: any): ItemDto => ({
  id: r.id,
  title: r.title,
  description: r.description,
  createdAt: new Date(r.created_at).toISOString(),
});

export const resolvers = {
  health: () => "ok",

  items: async ({ limit }: { limit?: number }) => {
    const n = Math.min(Math.max(limit ?? 50, 1), 100);
    const { rows } = await query("select id, title, description, created_at from items order by created_at desc limit $1", [n]);
    return rows.map(toItem);
  },

  item: async ({ id }: { id: string }) => {
    if (!UUID.test(id)) throw new GraphQLError("id must be a UUID");
    const { rows } = await query("select id, title, description, created_at from items where id = $1", [id]);
    return rows[0] ? toItem(rows[0]) : null;
  },

  createItem: async ({ title, description }: { title: string; description?: string | null }) => {
    const t = title?.trim();
    if (!t || t.length > 120) throw new GraphQLError("title must be 1-120 characters");
    if (description && description.length > 1000) throw new GraphQLError("description must be at most 1000 characters");
    const { rows } = await query(
      "insert into items (title, description) values ($1, $2) returning id, title, description, created_at",
      [t, description?.trim() || null],
    );
    const item = toItem(rows[0]);
    // Real-time fan-out must never fail the mutation
    await publishItemCreated(item).catch((err) => log("error", "publish_failed", { error: String(err) }));
    return item;
  },

  deleteItem: async ({ id }: { id: string }) => {
    if (!UUID.test(id)) throw new GraphQLError("id must be a UUID");
    const res = await query("delete from items where id = $1", [id]);
    return (res.rowCount ?? 0) > 0;
  },

  // Served by the private GraphQL service on Fargate
  stats: () => fetchStats(),
};
