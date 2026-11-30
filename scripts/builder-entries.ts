import { listBuilderEntries, markBuilderWinner } from '../lib/builder-entries';
import { pool } from '../lib/db';

async function main() {
  const [action, id, ...extra] = process.argv.slice(2);
  if (action && (action !== 'winner' || !id || !/^[1-9][0-9]{0,17}$/.test(id) || extra.length)) {
    throw new Error('Use npm run builder-entries or npm run builder-entries -- winner ENTRY_ID.');
  }

  const db = pool();
  try {
    if (action === 'winner') {
      await markBuilderWinner(id);
      console.log(`Entry ${id} is recorded as the winner. The form is closed.`);
    } else {
      console.log(JSON.stringify(await listBuilderEntries(db), null, 2));
    }
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && !('code' in error) ? error.message : 'Couldn’t review builder entries. Check DATABASE_URL and apply the migration.');
  process.exitCode = 1;
});
