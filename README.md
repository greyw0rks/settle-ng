# SettleNG

SettleNG is an invoice payment website for Nigerian contractors and the agencies that pay them. A contractor submits a fixed cNGN invoice. The agency signs a maximum USD₮ spend. A payer-side worker obtains an exact-output Textile quote, settles it on Celo, and verifies the contractor’s transfer before the website publishes a receipt link.

[Live website](https://settle-ng-eta.vercel.app/)

## Run the website

Use Node.js 22 or newer and a Postgres database dedicated to this workspace. Use a direct or session-mode connection for the worker’s payer lock.

```sh
npm ci
cp .env.example .env.local
```

Set `DATABASE_URL`, `WORKSPACE_ORIGIN`, `WORKSPACE_ID`, `WORKSPACE_ACCESS_KEY`, `PAYER_ADDRESS`, and `APPROVER_ADDRESS` in `.env.local`. Use `http://localhost:3000` locally and the exact HTTPS origin for a hosted website. Generate a unique workspace ID and access key with `openssl rand -hex 32` twice. Prefix the workspace ID with `0x`. The approver is the agency’s browser-wallet address and defaults to the payer when left blank.

```sh
node --env-file=.env.local --import tsx scripts/migrate.ts
npm run dev
```

Open [localhost:3000](http://localhost:3000) for the public homepage. **Open workspace** takes you to the four-step payment workspace at `/workspace`. Select **Unlock workspace** to access the agency’s invoices. Under **Invoices**, use **Share invoice link** for contractor intake and **Refresh invoices** to see newly submitted invoices. Contractors can open the link directly or paste it on the **For contractors** page at `/submit`. Changing the workspace access key replaces the intake link and expires existing workspace sessions. The agency can also enter an invoice directly.

Select an invoice in **Payments**. **Check price** fetches an indicative Textile price. **Approve spend** opens a wallet signature for the recipient, exact cNGN amount, USD₮ cap, and expiry. Signing queues settlement. Once the worker confirms the transfer, **View receipt** shows both transaction links and a shareable receipt for the contractor.

For hosting, run the migration against the hosted database and configure the same website variables on a Node.js host. Build with `npm run build` and serve with `npm start` on a self-hosted server. The website needs the two public wallet addresses. Keep the settlement key in the payer-side process.

## Run the payer-side worker

On the payer’s machine, copy `.env.worker.example` to a private file outside the repo. Use the same database, workspace ID, payer and approver addresses as the website. Set `PAYER_PRIVATE_KEY` for the dedicated settlement wallet, `CELO_ATTRIBUTION_CODE` from Loops, and optionally `CELO_RPC_URL` for a Celo mainnet RPC. The wallet pays in USD₮ and uses CELO for gas.

When the payer is ready to settle signed invoices, start the worker from the repo.

```sh
node --env-file="$HOME/.config/settleng/worker.env" --import tsx scripts/worker.ts --execute
```

The worker checks the firm quote against the signed cap, stages tagged transactions before sending them, and reconciles them by hash on restart. A paused payment can be retried from the website. If the swap already confirmed, retry resumes at payout. For **Needs review**, inspect the recorded transaction on Celo before taking action. Use a dedicated wallet for SettleNG so unrelated transactions cannot take its next nonce.

## Verify and register

```sh
npm test
npm run build
npm run typecheck
npm run quote -- 50000
```

The tests use a local database and transaction fixtures. The quote command fetches an unsigned indicative mainnet price. Gas is separate from the USD₮ cap.

The [Agents Open for Business entry](https://www.loops.house/agents-open-for-business/playground/submit) supplied `celo_a3c6fa45e214` and the agent wallet `0xc61bbc0cf5694ef410a578a9833f77c173790450`. The environment templates contain both public values. Use that wallet for the tagged Stablecoin Corridors conversion and payout.

Serve [`public/agent.json`](public/agent.json) at the website’s HTTPS `/agent.json` URL. Generate the tagged Identity Registry transaction payload, then submit it from the configured payer wallet using a signer that preserves the calldata.

```sh
node --env-file="$HOME/.config/settleng/worker.env" --import tsx scripts/register.ts https://your-domain.example/agent.json
node --env-file="$HOME/.config/settleng/worker.env" --import tsx scripts/register.ts --verify 0xREGISTRATION_HASH
```

Add the returned agent ID and Celo registry to the `registrations` array in the published metadata. Record the agent ID, registration hash, and confirmed swap and payout for a real invoice from a contractor who meets the event’s independence criteria. Confirm attribution in Loops. [Textile RFQ documentation](https://docs.textilecredit.com/api/v2/rfq) · [Celo ERC-8004 documentation](https://docs.celo.org/build/agents/8004)

The agency approval in this release is checked by the payer-side worker. Altana’s onchain session limits and revocation are a separate track integration.

## Site assets

Homepage photography is from Pexels. [Desk portrait](https://www.pexels.com/photo/3769021/) · [Design workspace](https://www.pexels.com/photo/4348401/) · [Pexels license](https://www.pexels.com/license/)

Bricolage Grotesque is self-hosted under the [SIL Open Font License](app/fonts/bricolage-OFL.txt).
