import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { NextRequest, NextResponse } from 'next/server';
import { accessRequest, saveAccessRequest } from '../../../lib/access-requests';
import { webConfig } from '../../../lib/config';
import { requireOrigin } from '../../../lib/web-access';
import { WorkspaceError } from '../../../lib/workspace-data';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const { accessKey, origin } = webConfig();
    requireOrigin(request, origin);
    const input = accessRequest.safeParse(await request.json());
    if (!input.success) return NextResponse.json({ error: input.error.issues[0].message }, { status: 400 });

    const forwarded = process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for')?.trim() : undefined;
    const clientIp = forwarded && isIP(forwarded) ? forwarded : null;
    const sourceHash = createHmac('sha256', accessKey).update(`settleng:access:${clientIp ?? 'shared'}`).digest('hex');
    const retryAfter = await saveAccessRequest(input.data, sourceHash, clientIp ? 8 : 30);
    if (retryAfter !== null) {
      return NextResponse.json({ error: 'Too many requests. Try again in a little while.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } });
    }
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Check the form and try again.' }, { status: 400 });
    console.error('SettleNG access request failed', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'We couldn’t submit your request. Try again shortly.' }, { status: 503 });
  }
}
