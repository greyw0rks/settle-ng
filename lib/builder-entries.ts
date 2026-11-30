import { createHash } from 'node:crypto';
import { z } from 'zod';
import { transaction, type Database } from './db';
import { intakeRetryAfter } from './public-intake';

export const builderEntry = z.object({
  handle: z.string().trim().transform(value => value.replace(/^@/, '').toLowerCase())
    .pipe(z.string().regex(/^[a-z0-9_]{1,15}$/, 'Enter your X username.')),
  url: z.string().trim().max(2048).refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }, 'Enter a public HTTPS link to your prototype.').transform(value => new URL(value).href)
    .pipe(z.string().max(2048, 'Use a shorter prototype link.')),
  notes: z.string().trim().min(1, 'Describe how you used the five skills.').max(2000)
    .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), 'Enter notes as plain text.'),
});

type EntryInput = z.output<typeof builderEntry>;
type Receipt = { id: string; created_at: Date };
type SaveResult = { kind: 'received'; receipt: Receipt } | { kind: 'closed' } | { kind: 'limited'; retryAfter: number };

async function lockBuilderProgram(db: Database) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['SettleNG/builder-program']);
}

export async function builderWinner(db: Database) {
  return (await db.query<{ id: string }>('SELECT id FROM builder_entries WHERE winner_at IS NOT NULL')).rows[0]?.id;
}

export function saveBuilderEntry(input: EntryInput, sourceHash: string, hourlyLimit: number): Promise<SaveResult> {
  const entryHash = createHash('sha256').update(JSON.stringify([input.handle, input.url, input.notes])).digest('hex');
  return transaction(async db => {
    await lockBuilderProgram(db);
    const { rows: [existing] } = await db.query<Receipt>(
      'SELECT id, created_at FROM builder_entries WHERE entry_hash = $1', [entryHash],
    );
    if (existing) return { kind: 'received', receipt: existing };
    if (await builderWinner(db)) return { kind: 'closed' };

    const retryAfter = await intakeRetryAfter(db, 'builder_entries', sourceHash, hourlyLimit);
    if (retryAfter !== null) return { kind: 'limited', retryAfter };

    const { rows: [receipt] } = await db.query<Receipt>(`
      INSERT INTO builder_entries (handle, url, notes, entry_hash, source_hash)
      VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at
    `, [input.handle, input.url, input.notes, entryHash, sourceHash]);
    return { kind: 'received', receipt };
  });
}

export async function listBuilderEntries(db: Database) {
  const { rows } = await db.query<Receipt & EntryInput & { winner_at: Date | null }>(
    'SELECT id, handle, url, notes, created_at, winner_at FROM builder_entries ORDER BY id',
  );
  return rows;
}

export function markBuilderWinner(id: string) {
  return transaction(async db => {
    await lockBuilderProgram(db);
    const winner = await builderWinner(db);
    if (winner === id) return;
    if (winner) throw new Error(`Entry ${winner} is already recorded as the winner.`);
    const updated = await db.query('UPDATE builder_entries SET winner_at = clock_timestamp() WHERE id = $1', [id]);
    if (!updated.rowCount) throw new Error(`Entry ${id} was not found.`);
  });
}
