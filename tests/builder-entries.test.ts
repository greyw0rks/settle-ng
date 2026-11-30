import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/builder-entries/route';
import { builderWinner, listBuilderEntries, markBuilderWinner } from '../lib/builder-entries';
import { pool } from '../lib/db';

test('builder entries get durable receipts and stop when one winner is recorded', async t => {
  const sql = await PGlite.create();
  t.after(() => sql.close());
  await sql.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const socket = new PGLiteSocketServer({ db: sql, port: 0 });
  await socket.start();
  const origin = 'https://settleng.example';
  process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`;
  process.env.WORKSPACE_ID = `0x${'aa'.repeat(32)}`;
  process.env.PAYER_ADDRESS = '0x1111111111111111111111111111111111111111';
  process.env.WORKSPACE_ACCESS_KEY = 'test'.repeat(16);
  process.env.WORKSPACE_ORIGIN = origin;
  process.env.VERCEL = '1';
  const db = pool();

  const first = { handle: '@FirstBuilder', url: 'https://prototype.example', notes: 'Five skills documented in the build notes.' };
  const second = { ...first, handle: '@SecondBuilder' };
  function submit(body: unknown, from = origin) {
    return POST(new NextRequest(`${origin}/api/builder-entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: from, 'x-vercel-forwarded-for': '192.0.2.6' },
      body: JSON.stringify(body),
    }));
  }

  try {
    assert.equal((await submit(first, 'https://elsewhere.example')).status, 403);
    assert.equal((await submit({ ...first, url: 'http://prototype.example' })).status, 400);
    assert.equal((await submit({ ...first, url: 'https://private:secret@prototype.example' })).status, 400);
    assert.equal(await builderWinner(db), undefined);

    const response = await submit(first);
    assert.equal(response.status, 202);
    const receipt = await response.json();
    assert.ok(Date.parse(receipt.receivedAt));
    const retry = await submit({ ...first, handle: 'firstbuilder', url: 'https://prototype.example/' });
    assert.equal(retry.status, 202);
    assert.deepEqual(await retry.json(), receipt);

    const laterResponse = await submit(second);
    assert.equal(laterResponse.status, 202);
    const later = await laterResponse.json();
    assert.deepEqual((await listBuilderEntries(db)).map(row => row.id), [receipt.id, later.id]);
    for (let index = 0; index < 6; index++) {
      assert.equal((await submit({ ...first, handle: `builder${index}` })).status, 202);
    }
    const overLimit = await submit({ ...first, handle: 'another' });
    assert.equal(overLimit.status, 429);
    assert.ok(Number(overLimit.headers.get('Retry-After')) > 0);

    await assert.rejects(markBuilderWinner('99999'), /was not found/);
    await markBuilderWinner(receipt.id);
    await markBuilderWinner(receipt.id);
    assert.equal(await builderWinner(db), receipt.id);
    await assert.rejects(markBuilderWinner(later.id), /already recorded/);
    assert.equal((await submit({ ...first, handle: '@LateBuilder' })).status, 409);
    assert.deepEqual(await (await submit(first)).json(), receipt);
    assert.equal((await listBuilderEntries(db)).length, 8);
  } finally {
    await db.end();
    await socket.stop();
  }
});
