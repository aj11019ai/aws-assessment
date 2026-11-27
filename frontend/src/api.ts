export interface Item {
  id: string;
  title: string;
  description: string | null;
  createdAt: string;
}

export interface Stats {
  totalItems: number;
  latestItemAt: string | null;
  generatedAt: string;
  source: string;
}

const GRAPHQL_URL = import.meta.env.VITE_GRAPHQL_URL;
const WS_URL = import.meta.env.VITE_WS_URL;

async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message);
  return json.data as T;
}

const ITEM_FIELDS = "id title description createdAt";

export const listItems = () => gql<{ items: Item[] }>(`query { items(limit: 50) { ${ITEM_FIELDS} } }`).then((d) => d.items);

export const createItem = (title: string, description: string) =>
  gql<{ createItem: Item }>(
    `mutation ($title: String!, $description: String) { createItem(title: $title, description: $description) { ${ITEM_FIELDS} } }`,
    { title, description: description || null },
  ).then((d) => d.createItem);

export const deleteItem = (id: string) =>
  gql<{ deleteItem: boolean }>(`mutation ($id: ID!) { deleteItem(id: $id) }`, { id }).then((d) => d.deleteItem);

export const getStats = () => gql<{ stats: Stats }>(`query { stats { totalItems latestItemAt generatedAt source } }`).then((d) => d.stats);

// Live updates over the API Gateway WebSocket API. Reconnects with backoff.
export function subscribeToNewItems(onItem: (item: Item) => void, onStatus: (live: boolean) => void): () => void {
  if (!WS_URL) return () => undefined;
  let socket: WebSocket | undefined;
  let closed = false;
  let delay = 1000;

  const open = () => {
    socket = new WebSocket(WS_URL);
    socket.onopen = () => {
      delay = 1000;
      socket?.send(JSON.stringify({ type: "subscribe", id: "1", query: `subscription { itemCreated { ${ITEM_FIELDS} } }` }));
    };
    socket.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "ack") onStatus(true);
      if (msg.type === "next" && msg.payload?.data?.itemCreated) onItem(msg.payload.data.itemCreated);
    };
    socket.onclose = () => {
      onStatus(false);
      if (!closed) setTimeout(open, (delay = Math.min(delay * 2, 15000)));
    };
  };
  open();
  return () => {
    closed = true;
    socket?.close();
  };
}
