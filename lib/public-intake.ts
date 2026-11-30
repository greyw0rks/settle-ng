import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { Database } from './db';

export function intakeSource(request: Request, accessKey: string, scope: 'access' | 'builder') {
  const forwarded = process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for')?.trim() : undefined;
  const clientIp = forwarded && isIP(forwarded) ? forwarded : null;
  const sourceHash = createHmac('sha256', accessKey).update(`settleng:${scope}:${clientIp ?? 'shared'}`).digest('hex');
  return { sourceHash, hourlyLimit: clientIp ? 8 : 30 };
}

export async function intakeRetryAfter(db: Database, table: 'access_requests' | 'builder_entries', sourceHash: string, hourlyLimit: number) {
  const { rows: [usage] } = await db.query<{ count: number; retry_after: number | null }>(`
    SELECT count(*)::integer AS count,
      ceil(extract(epoch FROM min(created_at) + interval '1 hour' - statement_timestamp()))::integer AS retry_after
    FROM ${table}
    WHERE source_hash = $1 AND created_at > statement_timestamp() - interval '1 hour'
  `, [sourceHash]);
  return usage.count >= hourlyLimit ? Math.max(usage.retry_after ?? 1, 1) : null;
}
