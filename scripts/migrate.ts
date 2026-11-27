import { readFile } from 'node:fs/promises';
import { pool } from '../lib/db';

async function main() {
  const db = pool();
  try {
    await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    console.log('SettleNG schema is ready.');
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Database migration failed.');
  process.exitCode = 1;
});
