import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { Pool, type QueryResult, type QueryResultRow } from "pg";

const secrets = new SecretsManagerClient({});
let pool: Pool | undefined;

// Credentials come from the RDS-managed secret in Secrets Manager (never from env vars or code).
export async function getPool(): Promise<Pool> {
  if (pool) return pool;
  const res = await secrets.send(new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN! }));
  const { username, password } = JSON.parse(res.SecretString ?? "{}");
  pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME,
    user: username,
    password,
    max: 2, // each Lambda container handles one request at a time; keep connections low
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    // Traffic is encrypted (rds.force_ssl=1). Hardening: bundle the RDS CA and set rejectUnauthorized: true.
    ssl: { rejectUnauthorized: false },
  });
  return pool;
}

async function resetPool(): Promise<void> {
  const old = pool;
  pool = undefined;
  await old?.end().catch(() => undefined);
}

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
  try {
    return await (await getPool()).query<T>(text, params);
  } catch (err: any) {
    // 28P01 = invalid_password: the managed secret was rotated. Reload credentials and retry once.
    if (err?.code === "28P01") {
      await resetPool();
      return (await getPool()).query<T>(text, params);
    }
    throw err;
  }
}
