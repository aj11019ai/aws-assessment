// Calls the PRIVATE GraphQL service running on ECS Fargate (internal ALB, no public access).
export interface Stats {
  totalItems: number;
  latestItemAt: string | null;
  generatedAt: string;
  source: string;
}

export async function fetchStats(): Promise<Stats> {
  const res = await fetch(`${process.env.FARGATE_URL}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ stats { totalItems latestItemAt generatedAt } }" }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`private graphql service returned ${res.status}`);
  const json: any = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message);
  return { ...json.data.stats, source: "fargate-private-graphql" };
}
