import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { Pool, type QueryResult, type QueryResultRow } from "pg";

const secrets = new SecretsManagerClient({});
let pool: Pool | undefined;

// Credentials are read at runtime with the ECS *task role* (least privilege: one secret only).
// This also survives automatic password rotation: on an auth failure we reload and retry once.
async function getPool(): Promise<Pool> {
  if (pool) return pool;
  const res = await secrets.send(new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN! }));
  const { username, password } = JSON.parse(res.SecretString ?? "{}");
  pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME,
    user: username,
    password,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: { rejectUnauthorized: false }, // encrypted in transit; see docs/DATABASE.md for CA pinning
  });
  return pool;
}

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
  try {
    return await (await getPool()).query<T>(text, params);
  } catch (err: any) {
    if (err?.code === "28P01") {
      const old = pool;
      pool = undefined;
      await old?.end().catch(() => undefined);
      return (await getPool()).query<T>(text, params);
    }
    throw err;
  }
}

export async function closePool(): Promise<void> {
  await pool?.end().catch(() => undefined);
}
