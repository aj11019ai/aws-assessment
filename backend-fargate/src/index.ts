import { closePool } from "./db";
import { createServer } from "./server";

const port = Number(process.env.PORT ?? 8080);
const server = createServer();
server.listen(port, () => console.log(JSON.stringify({ level: "info", msg: "listening", port })));

// Graceful shutdown: ECS sends SIGTERM during rolling deployments and scale-in
const shutdown = (signal: string) => {
  console.log(JSON.stringify({ level: "info", msg: "shutting_down", signal }));
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
