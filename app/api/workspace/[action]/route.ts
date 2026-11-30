import { NextRequest, NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { agentSettings, checkRegistration, noteRegistrationHash, prepareRegistration, rejectRegistration } from '../../../../lib/agent-registration';
import { approvalParams, invoiceId } from '../../../../lib/approval';
import { settlementMode, webConfig } from '../../../../lib/config';
import { invoiceSelect, pool, type InvoiceRow } from '../../../../lib/db';
import { NeedsReview } from '../../../../lib/settlement';
import { previewQuote, QuoteUnavailable, textileProof } from '../../../../lib/textile';
import { noteWalletHash, planWalletCall, quoteForWallet, reconcileWalletCall, rejectWalletCall, walletHash, walletPlanInput } from '../../../../lib/wallet-settlement';
import { cookieName, hasIntakeAccess, intakeToken, requireOrigin, requireSession, sameSecret, sessionCookie, sessionLifetime } from '../../../../lib/web-access';
import { approveInvoice, createInvoice, invoiceById, invoiceRevision, newInvoice, readInvoice, retryInvoice, reviseInvoice, WorkspaceError } from '../../../../lib/workspace-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Context = { params: Promise<{ action: string }> };
function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

function failure(error: unknown) {
  if (error instanceof WorkspaceError) return json({ error: error.message }, error.status);
  if (error instanceof QuoteUnavailable || error instanceof NeedsReview) return json({ error: error.message }, 409);
  if (error instanceof ZodError) return json({ error: error.issues[0]?.message ?? 'Check the submitted values.' }, 400);
  if (error instanceof SyntaxError) return json({ error: 'The submitted data could not be read.' }, 400);
  console.error('SettleNG workspace error', error instanceof Error ? error.name : 'UnknownError');
  return json({ error: 'SettleNG could not complete this request. Try again shortly.' }, 503);
}

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { payer, approver, workspaceId, origin, accessKey } = requireSession(request);
    const { action } = await params;
    if (action === 'agent') return json(await agentSettings(payer, origin));
    if (action === 'invoices') {
      const { rows } = await pool().query<InvoiceRow>(`${invoiceSelect} ORDER BY id DESC`);
      return json({ invoices: rows, payer, approver, workspaceId, execution: settlementMode(), intakeUrl: `${origin}/submit/${intakeToken(accessKey)}` });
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
      const { trackingToken } = await createInvoice(newInvoice.parse(await request.json()));
      return json({ trackingPath: `/invoices/${trackingToken}` }, 201);
    }
    requireSession(request);
    const body = await request.json();
    if (action === 'agent-plan' || action === 'agent-reserve') {
      return json(await prepareRegistration(config.payer, config.origin, action === 'agent-reserve'));
    }
    if (action === 'agent-hash') {
      await noteRegistrationHash(config.payer, z.uuid().parse(body.reservation), walletHash.parse(body.hash));
      return json({ ok: true });
    }
    if (action === 'agent-reject') {
      await rejectRegistration(config.payer, z.uuid().parse(body.reservation));
      return json({ ok: true });
    }
    if (action === 'agent-check') return json(await checkRegistration(config.payer, config.origin, walletHash.optional().parse(body.hash)));
    if (action === 'create') return json(await createInvoice(newInvoice.parse(body)), 201);
    const id = invoiceId.parse(body.id);
    if (action === 'preview') return json(await previewQuote((await invoiceById(id)).amount));
    if (action === 'revise') {
      await reviseInvoice(id, invoiceRevision.parse(body));
      return json({ ok: true });
    }
    if (action === 'approve') {
      await approveInvoice(id, approvalParams.parse(body));
      return json({ ok: true });
    }
    if (action === 'retry') {
      await retryInvoice(id);
      return json({ ok: true });
    }
    if (action === 'wallet-quote') {
      await quoteForWallet(id, textileProof.parse(body));
      return json({ ok: true });
    }
    if (action === 'wallet-plan') return json(await planWalletCall(id));
    if (action === 'wallet-reserve') return json(await planWalletCall(id, walletPlanInput.parse(body)));
    if (action === 'wallet-hash') {
      await noteWalletHash(id, z.uuid().parse(body.reservation), walletHash.parse(body.hash));
      return json({ ok: true });
    }
    if (action === 'wallet-reject') {
      await rejectWalletCall(id, z.uuid().parse(body.reservation));
      return json({ ok: true });
    }
    if (action === 'wallet-reconcile') {
      await reconcileWalletCall(id, walletHash.optional().parse(body.hash));
      return json(await readInvoice(id));
    }
    return json({ error: 'Page not found.' }, 404);
  } catch (error) {
    return failure(error);
  }
}
