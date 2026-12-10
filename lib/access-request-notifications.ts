import type { AccessRequest } from './access-requests';
import type { Database } from './db';

export class AccessRequestDeliveryError extends Error {}

export async function forwardAccessRequest(db: Database, id: string, formId: string) {
  // Claim the request for longer than the HTTP timeout so concurrent retries share one delivery attempt.
  const { rows: [request] } = await db.query<AccessRequest & { retry_at: string }>(`
    UPDATE access_requests SET notification_retry_at = statement_timestamp() + interval '1 minute'
    WHERE id = $1 AND notification_retry_at <= statement_timestamp()
    RETURNING agency, contact, email, payer, notification_retry_at::text AS retry_at
  `, [id]);
  if (!request) return false;

  const response = await fetch(`https://submit-form.com/${encodeURIComponent(formId)}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(5_000),
    body: JSON.stringify({
      _email: { subject: 'SettleNG workspace access request' },
      'Request ID': id,
      'Agency name': request.agency,
      'Contact name': request.contact,
      email: request.email,
      'Public Celo payer address': request.payer ?? 'Not provided',
    }),
  }).catch((error: unknown) => {
    const cause = error instanceof Error ? (error.cause as NodeJS.ErrnoException | undefined) : undefined;
    const reason = cause?.code ?? (error instanceof Error ? error.name : 'UnknownError');
    throw new AccessRequestDeliveryError(`Formspark connection failed (${reason})`);
  });
  if (!response.ok) throw new AccessRequestDeliveryError(`Formspark returned HTTP ${response.status}`);

  await db.query('UPDATE access_requests SET notification_retry_at = NULL WHERE id = $1 AND notification_retry_at = $2',
    [id, request.retry_at]);
  return true;
}
