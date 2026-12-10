import { AccessRequestDeliveryError, forwardAccessRequest } from '../lib/access-request-notifications';
import { listAccessRequests } from '../lib/access-requests';
import { pool } from '../lib/db';

async function retryNotifications(db: ReturnType<typeof pool>) {
  const formId = process.env.ACCESS_REQUEST_EMAIL_FORM_ID?.trim();
  if (!formId) {
    console.error('Set ACCESS_REQUEST_EMAIL_FORM_ID to retry forwarding.');
    process.exitCode = 1;
    return;
  }
  const { rows } = await db.query<{ id: string }>(`
    SELECT id FROM access_requests WHERE notification_retry_at <= statement_timestamp() ORDER BY id LIMIT 50
  `);
  let accepted = 0;
  for (const { id } of rows) {
    try {
      if (await forwardAccessRequest(db, id, formId)) accepted++;
    } catch (error) {
      const reason = error instanceof AccessRequestDeliveryError ? error.message : 'Database error';
      console.error('Email still pending for request', id, reason);
      process.exitCode = 1;
    }
  }
  console.log(`Formspark accepted ${accepted} request(s).`);
}

async function main() {
  const db = pool();
  try {
    if (process.argv[2] === '--retry-notifications') return await retryNotifications(db);
    const email = process.argv[2]?.trim().toLowerCase();
    const requests = await listAccessRequests(db, email);
    if (requests.length) console.table(requests);
    else console.log('No access requests found.');
  } finally {
    await db.end();
  }
}

main().catch(() => {
  console.error('Couldn’t read access requests. Check DATABASE_URL and run the database migration.');
  process.exitCode = 1;
});
