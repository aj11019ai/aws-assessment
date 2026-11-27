import { FormEvent, useCallback, useEffect, useState } from "react";
import { Item, Stats, createItem, deleteItem, getStats, listItems, subscribeToNewItems } from "./api";

const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const refreshStats = useCallback(() => {
    getStats().then(setStats).catch(() => setStats(null));
  }, []);

  useEffect(() => {
    listItems()
      .then(setItems)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    refreshStats();
    return subscribeToNewItems(
      (item) => {
        // The creator's own tab also receives the event: merge by id to avoid duplicates
        setItems((prev) => (prev.some((i) => i.id === item.id) ? prev : [item, ...prev]));
        refreshStats();
      },
      setLive,
    );
  }, [refreshStats]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const item = await createItem(title, description);
      setItems((prev) => (prev.some((i) => i.id === item.id) ? prev : [item, ...prev]));
      setTitle("");
      setDescription("");
      refreshStats();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(id: string) {
    setError(null);
    try {
      await deleteItem(id);
      setItems((prev) => prev.filter((i) => i.id !== id));
      refreshStats();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main>
      <header>
        <h1>Item board</h1>
        <span className={live ? "pill live" : "pill"} role="status">
          {live ? "Live updates on" : "Connecting to live updates"}
        </span>
      </header>

      <section className="stats" aria-label="Totals from the private service">
        <div>
          <strong>{stats ? stats.totalItems : "–"}</strong>
          <span>items stored</span>
        </div>
        <div>
          <strong>{stats?.latestItemAt ? fmt(stats.latestItemAt) : "–"}</strong>
          <span>latest item</span>
        </div>
        <p>{stats ? `Counted by the private ${stats.source.replace("-", " ")} service` : "Totals unavailable right now"}</p>
      </section>

      <form onSubmit={onSubmit}>
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required placeholder="Renew SSL certificate" />
        </label>
        <label>
          Details (optional)
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} rows={2} />
        </label>
        <button type="submit" disabled={saving || !title.trim()}>
          {saving ? "Adding…" : "Add item"}
        </button>
      </form>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="empty">Loading items…</p>
      ) : items.length === 0 ? (
        <p className="empty">No items yet. Add the first one above and it appears in every open tab.</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <h2>{item.title}</h2>
                {item.description && <p>{item.description}</p>}
                <time dateTime={item.createdAt}>{fmt(item.createdAt)}</time>
              </div>
              <button className="ghost" onClick={() => onDelete(item.id)} aria-label={`Delete ${item.title}`}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
