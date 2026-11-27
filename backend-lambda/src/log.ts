export function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}): void {
  // One JSON object per line => easy to query with CloudWatch Logs Insights
  console.log(JSON.stringify({ level, msg, ...extra }));
}
