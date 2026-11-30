import { NextResponse } from 'next/server';
import { publishedAgentId } from '../../lib/agent-registration';
import { payerAddress } from '../../lib/config';
import { agentRegistry } from '../../lib/identity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const agentId = process.env.DATABASE_URL && process.env.PAYER_ADDRESS ? await publishedAgentId(payerAddress()) : null;
  const id = agentId !== null && Number.isSafeInteger(Number(agentId)) ? Number(agentId) : agentId;
  return NextResponse.json({
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'SettleNG',
    description: 'SettleNG uses Textile FX to settle fixed cNGN invoices from an agency’s USD₮ on Celo under a signed budget. It verifies the contractor transfer and records the receipt.',
    services: [],
    x402Support: false,
    active: true,
    supportedTrust: ['reputation'],
    registrations: id === null ? [] : [{ agentId: id, agentRegistry }],
  }, { headers: { 'cache-control': 'no-store' } });
}
