import { z } from 'zod';
import { address } from './approval';
import { transaction, type Database } from './db';
import { intakeRetryAfter } from './public-intake';

export const accessRequest = z.object({
  agency: z.string().trim().min(1, 'Enter the agency name.').max(120).regex(/^[^\p{Cc}]+$/u, 'Enter the agency name on one line.'),
  contact: z.string().trim().min(1, 'Enter your name.').max(100).regex(/^[^\p{Cc}]+$/u, 'Enter your name on one line.'),
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid work email.').max(254)),
  payer: z.string().trim().pipe(z.union([z.literal(''), address])).optional().transform(value => value || null),
});

export type AccessRequest = z.output<typeof accessRequest>;
type RequestRow = AccessRequest & { id: string; created_at: Date; notification_pending: boolean };

export function saveAccessRequest(input: AccessRequest, sourceHash: string, hourlyLimit: number) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`SettleNG/access-source/${sourceHash}`]);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`SettleNG/access-email/${input.email}`]);

    const { rows: [previous] } = await db.query<Pick<RequestRow, 'id' | 'agency' | 'contact' | 'payer' | 'notification_pending'>>(`
      SELECT id, agency, contact, payer, notification_retry_at IS NOT NULL AS notification_pending
      FROM access_requests WHERE email = $1 ORDER BY id DESC LIMIT 1
    `, [input.email]);
    if (previous?.agency === input.agency && previous.contact === input.contact && previous.payer === input.payer) {
      return { retryAfter: null, notificationId: previous.notification_pending ? previous.id : null };
    }

    const retryAfter = await intakeRetryAfter(db, 'access_requests', sourceHash, hourlyLimit);
    if (retryAfter !== null) return { retryAfter, notificationId: null };

    const { rows: [saved] } = await db.query<{ id: string }>(`
      INSERT INTO access_requests (agency, contact, email, payer, source_hash, notification_retry_at)
      VALUES ($1, $2, $3, $4, $5, statement_timestamp())
      RETURNING id
    `, [input.agency, input.contact, input.email, input.payer, sourceHash]);
    return { retryAfter: null, notificationId: saved.id };
  });
}

export async function listAccessRequests(db: Database, email?: string) {
  const columns = 'id, agency, contact, email, payer, created_at, notification_retry_at IS NOT NULL AS notification_pending';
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
