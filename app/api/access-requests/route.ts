import { NextRequest, NextResponse } from 'next/server';
import { AccessRequestDeliveryError, forwardAccessRequest } from '../../../lib/access-request-notifications';
import { accessRequest, saveAccessRequest } from '../../../lib/access-requests';
import { webConfig } from '../../../lib/config';
import { pool } from '../../../lib/db';
import { intakeSource } from '../../../lib/public-intake';
import { requireOrigin } from '../../../lib/web-access';
import { WorkspaceError } from '../../../lib/workspace-data';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const { accessKey, origin } = webConfig();
    requireOrigin(request, origin);
    const input = accessRequest.safeParse(await request.json());
    if (!input.success) return NextResponse.json({ error: input.error.issues[0].message }, { status: 400 });

    const { sourceHash, hourlyLimit } = intakeSource(request, accessKey, 'access');
    const formId = process.env.ACCESS_REQUEST_EMAIL_FORM_ID?.trim();
    const { retryAfter, notificationId } = await saveAccessRequest(input.data, sourceHash, hourlyLimit);
    if (retryAfter !== null) {
      return NextResponse.json({ error: 'Too many requests. Try again in a little while.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } });
    }
    if (formId && notificationId) {
      try {
        await forwardAccessRequest(pool(), notificationId, formId);
      } catch (error) {
        const reason = error instanceof AccessRequestDeliveryError ? error.message : 'Database error';
        console.error('SettleNG access request email pending for request', notificationId, reason);
      }
    }
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Check the form and try again.' }, { status: 400 });
    console.error('SettleNG access request failed', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'We couldn’t submit your request. Try again shortly.' }, { status: 503 });
  }
}
