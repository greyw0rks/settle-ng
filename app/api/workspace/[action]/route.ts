import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { approvalParams, invoiceId } from '../../../../lib/approval';
import { webConfig } from '../../../../lib/config';
import { invoiceSelect, pool, type InvoiceRow } from '../../../../lib/db';
import { previewQuote, QuoteUnavailable } from '../../../../lib/textile';
import { cookieName, hasIntakeAccess, intakeToken, requireOrigin, requireSession, sameSecret, sessionCookie, sessionLifetime } from '../../../../lib/web-access';
import { approveInvoice, createInvoice, invoiceById, newInvoice, readInvoice, retryInvoice, WorkspaceError } from '../../../../lib/workspace-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ action: string }> };
function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

function failure(error: unknown) {
  if (error instanceof WorkspaceError) return json({ error: error.message }, error.status);
  if (error instanceof QuoteUnavailable) return json({ error: error.message }, 409);
  if (error instanceof ZodError) return json({ error: error.issues[0]?.message ?? 'Check the submitted values.' }, 400);
  if (error instanceof SyntaxError) return json({ error: 'The submitted data could not be read.' }, 400);
  console.error('SettleNG workspace error', error instanceof Error ? error.name : 'UnknownError');
  return json({ error: 'SettleNG could not complete this request. Try again shortly.' }, 503);
}

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { payer, approver, workspaceId, origin, accessKey } = requireSession(request);
    const { action } = await params;
    if (action === 'invoices') {
      const { rows } = await pool().query<InvoiceRow>(`${invoiceSelect} ORDER BY id DESC`);
      return json({ invoices: rows, payer, approver, workspaceId, intakeUrl: `${origin}/submit/${intakeToken(accessKey)}` });
    }
    if (action === 'invoice') return json(await readInvoice(invoiceId.parse(request.nextUrl.searchParams.get('id'))));
    return json({ error: 'Page not found.' }, 404);
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const config = webConfig();
    requireOrigin(request, config.origin);
    const { action } = await params;
    if (action === 'login') {
      const { key } = await request.json();
      if (typeof key !== 'string' || key.length > 512 || !sameSecret(key, config.accessKey)) {
        throw new WorkspaceError('The access key does not match.', 401);
      }
      const response = json({ ok: true });
      response.cookies.set(cookieName, sessionCookie(config.accessKey), {
        httpOnly: true, sameSite: 'strict', secure: config.secure, path: '/', maxAge: sessionLifetime,
      });
      return response;
    }
    if (action === 'logout') {
      const response = json({ ok: true });
      response.cookies.set(cookieName, '', { httpOnly: true, sameSite: 'strict', secure: config.secure, path: '/', maxAge: 0 });
      return response;
    }
    if (action === 'intake') {
      const token = request.headers.get('x-settleng-intake') ?? '';
      if (!hasIntakeAccess(token, config.accessKey)) throw new WorkspaceError('This invoice submission link has expired.', 403);
      await createInvoice(newInvoice.parse(await request.json()));
      return json({ ok: true }, 201);
    }
    requireSession(request);
    const body = await request.json();
    if (action === 'create') return json(await createInvoice(newInvoice.parse(body)), 201);
    const id = invoiceId.parse(body.id);
    if (action === 'preview') return json(await previewQuote((await invoiceById(id)).amount));
    if (action === 'approve') {
      await approveInvoice(id, approvalParams.parse(body));
      return json({ ok: true });
    }
    if (action === 'retry') {
      await retryInvoice(id);
      return json({ ok: true });
    }
    return json({ error: 'Page not found.' }, 404);
  } catch (error) {
    return failure(error);
  }
}
