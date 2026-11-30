import { listAccessRequests } from '../lib/access-requests';
import { pool } from '../lib/db';

async function main() {
  const db = pool();
  try {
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
