import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/access-requests/route';
import { listAccessRequests } from '../lib/access-requests';
import { pool } from '../lib/db';

test('access requests preserve revisions and limit writes from one client', async t => {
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
  const formId = 'abcDEF123';
  process.env.ACCESS_REQUEST_EMAIL_FORM_ID = formId;
  process.env.VERCEL = '1';
  const db = pool();
  const notifications: { url: string; body: Record<string, unknown> }[] = [];
  let notificationStatus = 200;
  let waitForDelivery: (() => Promise<void>) | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    notifications.push({ url, body: JSON.parse(String(options.body)) });
    await waitForDelivery?.();
    return Response.json({ data: 'test' }, { status: notificationStatus });
  });

  const initial = { agency: 'Studio One', contact: 'Ada', email: ' ADA@studio.example ', payer: '' };
  const corrected = { ...initial, contact: 'Ada Okafor', email: 'ada@studio.example', payer: process.env.PAYER_ADDRESS };
  function submit(body: unknown, options: { origin?: string; ip?: string } = {}) {
    return POST(new NextRequest(`${origin}/api/access-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        origin: options.origin ?? origin,
        'x-vercel-forwarded-for': options.ip ?? '192.0.2.1',
      },
      body: JSON.stringify(body),
    }));
  }

  try {
    assert.equal((await submit(initial, { origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await submit({ ...initial, payer: 'invalid' })).status, 400);
    assert.equal(notifications.length, 0);
    assert.equal((await submit(initial)).status, 202);
    assert.equal((await submit(corrected)).status, 202);
    assert.equal((await submit(corrected)).status, 202);
    assert.equal(notifications.length, 2);
    assert.equal(notifications[0].url, `https://submit-form.com/${formId}`);
    assert.deepEqual(notifications[0].body, {
      _email: { subject: 'SettleNG workspace access request' },
      'Request ID': '1',
      'Agency name': 'Studio One',
      'Contact name': 'Ada',
      email: 'ada@studio.example',
      'Public Celo payer address': 'Not provided',
    });
    assert.equal(notifications[1].body['Public Celo payer address'], corrected.payer);

    const history = await listAccessRequests(db, 'ada@studio.example');
    assert.deepEqual(history.map(({ contact, payer }) => ({ contact, payer })), [
      { contact: 'Ada Okafor', payer: process.env.PAYER_ADDRESS },
      { contact: 'Ada', payer: null },
    ]);
    assert.ok(history.every(request => !request.notification_pending));
    assert.deepEqual((await listAccessRequests(db)).map(({ contact }) => contact), ['Ada Okafor']);

    for (let index = 0; index < 6; index++) {
      assert.equal((await submit({ ...initial, email: `contact${index}@studio.example` })).status, 202);
    }
    const extra = { ...initial, email: 'new@studio.example' };
    const limited = await submit(extra);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('Retry-After')) > 0);
    assert.equal((await submit(corrected)).status, 202);
    assert.equal(notifications.length, 8);
    assert.deepEqual(await listAccessRequests(db, extra.email), []);
    assert.equal((await submit(extra, { ip: '192.0.2.2' })).status, 202);

    await db.query("UPDATE access_requests SET created_at = created_at - interval '2 hours'");
    const later = { ...initial, email: 'later@studio.example' };
    notificationStatus = 503;
    assert.equal((await submit(later)).status, 202);
    assert.equal((await listAccessRequests(db, later.email))[0].notification_pending, true);
    assert.equal((await submit(later)).status, 202);
    assert.equal(notifications.length, 10);

    await db.query("UPDATE access_requests SET notification_retry_at = statement_timestamp() WHERE email = $1", [later.email]);
    notificationStatus = 200;
    const deliveryStarted = Promise.withResolvers<void>();
    const finishDelivery = Promise.withResolvers<void>();
    waitForDelivery = () => {
      deliveryStarted.resolve();
      return finishDelivery.promise;
    };
    const retry = submit(later);
    try {
      await Promise.race([deliveryStarted.promise, retry]);
      assert.equal(notifications.length, 11);
      assert.equal((await submit(later)).status, 202);
    } finally {
      finishDelivery.resolve();
    }
    assert.equal((await retry).status, 202);
    waitForDelivery = undefined;
    assert.equal(notifications.length, 11);
    assert.equal(notifications[9].body['Request ID'], notifications[10].body['Request ID']);
    const [saved] = await listAccessRequests(db, later.email);
    assert.equal(saved.notification_pending, false);

    const queued = { ...initial, email: 'queued@studio.example' };
    delete process.env.ACCESS_REQUEST_EMAIL_FORM_ID;
    assert.equal((await submit(queued)).status, 202);
    assert.equal((await listAccessRequests(db, queued.email))[0].notification_pending, true);
    assert.equal(notifications.length, 11);
    process.env.ACCESS_REQUEST_EMAIL_FORM_ID = formId;
    assert.equal((await submit(queued)).status, 202);
    assert.equal((await listAccessRequests(db, queued.email))[0].notification_pending, false);
    assert.equal(notifications.length, 12);
  } finally {
    await db.end();
    await socket.stop();
  }
});
