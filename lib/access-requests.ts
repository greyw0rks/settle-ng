import { z } from 'zod';
import { address } from './approval';
import { transaction, type Database } from './db';

export const accessRequest = z.object({
  agency: z.string().trim().min(1, 'Enter the agency name.').max(120).regex(/^[^\p{Cc}]+$/u, 'Enter the agency name on one line.'),
  contact: z.string().trim().min(1, 'Enter your name.').max(100).regex(/^[^\p{Cc}]+$/u, 'Enter your name on one line.'),
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid work email.').max(254)),
  payer: z.string().trim().pipe(z.union([z.literal(''), address])).optional().transform(value => value || null),
});

type AccessRequest = z.output<typeof accessRequest>;
type RequestRow = AccessRequest & { id: string; created_at: Date };

export function saveAccessRequest(input: AccessRequest, sourceHash: string, hourlyLimit: number) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`SettleNG/access-source/${sourceHash}`]);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`SettleNG/access-email/${input.email}`]);

    const { rows: [previous] } = await db.query<Pick<AccessRequest, 'agency' | 'contact' | 'payer'>>(
      'SELECT agency, contact, payer FROM access_requests WHERE email = $1 ORDER BY id DESC LIMIT 1', [input.email],
    );
    if (previous?.agency === input.agency && previous.contact === input.contact && previous.payer === input.payer) return null;

    const { rows: [usage] } = await db.query<{ count: number; retry_after: number | null }>(`
      SELECT count(*)::integer AS count,
        ceil(extract(epoch FROM min(created_at) + interval '1 hour' - statement_timestamp()))::integer AS retry_after
      FROM access_requests
      WHERE source_hash = $1 AND created_at > statement_timestamp() - interval '1 hour'
    `, [sourceHash]);
    if (usage.count >= hourlyLimit) return Math.max(usage.retry_after ?? 1, 1);

    await db.query('INSERT INTO access_requests (agency, contact, email, payer, source_hash) VALUES ($1, $2, $3, $4, $5)',
      [input.agency, input.contact, input.email, input.payer, sourceHash]);
    return null;
  });
}

export async function listAccessRequests(db: Database, email?: string) {
  const columns = 'id, agency, contact, email, payer, created_at';
  const result = email
    ? await db.query<RequestRow>(`SELECT ${columns} FROM access_requests WHERE email = $1 ORDER BY id DESC`, [email])
    : await db.query<RequestRow>(`
      SELECT * FROM (
        SELECT DISTINCT ON (email) ${columns}
        FROM access_requests ORDER BY email, id DESC
      ) AS latest ORDER BY id DESC LIMIT 50
    `);
  return result.rows;
}
