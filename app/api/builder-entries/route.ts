import { NextRequest, NextResponse } from 'next/server';
import { builderEntry, saveBuilderEntry } from '../../../lib/builder-entries';
import { webConfig } from '../../../lib/config';
import { intakeSource } from '../../../lib/public-intake';
import { requireOrigin } from '../../../lib/web-access';
import { WorkspaceError } from '../../../lib/workspace-data';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const { accessKey, origin } = webConfig();
    requireOrigin(request, origin);
    const input = builderEntry.safeParse(await request.json());
    if (!input.success) return NextResponse.json({ error: input.error.issues[0].message }, { status: 400 });

    const { sourceHash, hourlyLimit } = intakeSource(request, accessKey, 'builder');
    const result = await saveBuilderEntry(input.data, sourceHash, hourlyLimit);
    if (result.kind === 'closed') return NextResponse.json({ closed: true }, { status: 409 });
    if (result.kind === 'limited') {
      return NextResponse.json({ error: 'Too many submissions. Try again in a little while.' },
        { status: 429, headers: { 'Retry-After': String(result.retryAfter) } });
    }
    return NextResponse.json({ id: result.receipt.id, receivedAt: result.receipt.created_at.toISOString() }, { status: 202 });
  } catch (error) {
    if (error instanceof WorkspaceError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Check the form and try again.' }, { status: 400 });
    console.error('SettleNG builder entry failed', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'We couldn’t save your entry. Try again shortly.' }, { status: 503 });
  }
}
