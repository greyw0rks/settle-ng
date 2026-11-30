# SettleNG

Pay Nigerian contractors the exact cNGN they invoice from the USD₮ your agency already holds. SettleNG checks an exact-output Textile quote against the agency’s approved budget, prepares the transactions for the payer’s Celo wallet, and issues a receipt once the contractor’s transfer is verified.

[Live website](https://settle-ng-eta.vercel.app/)

## Onchain proof

SettleNG is entering Stablecoin Corridors. The listed payer is `0xc61bbc0cf5694ef410a578a9833f77c173790450` and the Loops tag is `celo_a3c6fa45e214`. [Payer activity on CeloScan](https://celoscan.io/address/0xc61bbc0cf5694ef410a578a9833f77c173790450) · [Live agent metadata](https://settle-ng-eta.vercel.app/agent.json)

| Track requirement | Evidence |
| --- | --- |
| ERC-8004 identity | Agent **#10185** on Celo mainnet. [Tagged registration](https://celoscan.io/tx/0x50c7f5d1a35ad461c216a9af17acecbdd992843c4544b351d44b8f898993cf23) |
| Tagged Textile conversion on Celo mainnet | Awaiting the first funded pilot invoice |
| cNGN payout to an independent contractor | Awaiting the first confirmed payout |

Once the swap and payout confirm, use their hashes and the original cNGN invoice amount to generate a redacted Markdown receipt. The command checks the registry, attribution tags, and exact token transfers using public Celo data. It leaves out invoice references, descriptions, and private links.

```sh
PAYER_ADDRESS=0xc61bbc0cf5694ef410a578a9833f77c173790450 \
  CELO_ATTRIBUTION_CODE=celo_a3c6fa45e214 \
  npm run --silent proof -- \
    0x50c7f5d1a35ad461c216a9af17acecbdd992843c4544b351d44b8f898993cf23 \
    SWAP_HASH PAYOUT_HASH INVOICE_CNGN > proof.md
```

Link the verified receipt here for judging. Confirm that the invoice is genuine and the receiving wallet belongs to a contractor funded independently of the team and its main funder. Document the pilot agency and its experience with permission. [Stablecoin Corridors requirements](https://www.loops.house/agents-open-for-business)

## Run the website

Use Node.js 22 or newer and a Postgres database dedicated to this workspace. Use a direct or session-mode connection for the worker’s payer lock.

```sh
npm ci
cp .env.example .env.local
```

Set `DATABASE_URL`, `WORKSPACE_ORIGIN`, `WORKSPACE_ID`, `WORKSPACE_ACCESS_KEY`, and `PAYER_ADDRESS` in `.env.local`. Set `CELO_ATTRIBUTION_CODE` to the tag assigned by Loops. Use `http://localhost:3000` locally and the exact HTTPS origin for a hosted website. Generate a unique workspace ID and access key with `openssl rand -hex 32` twice. Prefix the workspace ID with `0x`. The agency can set an `APPROVER_ADDRESS` or approve with the payer wallet.

```sh
node --env-file=.env.local --import tsx scripts/migrate.ts
npm run dev
```

Open [localhost:3000](http://localhost:3000) for the public homepage. **Open workspace** takes you to the four-step payment workspace at `/workspace`. Select **Unlock workspace** to access the agency’s invoices. Under **Invoices**, use **Share invoice link** for contractor intake and **Refresh invoices** to see newly submitted invoices. Contractors get a private tracking link when they submit. Changing the workspace access key replaces the intake link and expires workspace sessions. The agency can also enter an invoice directly.

1. Select an invoice in **Payments**. **Check price** fetches an indicative quote. **Approve spend** opens a wallet signature for the invoice version, recipient, exact cNGN amount, USD₮ cap, and expiry. Editing the recipient or amount requires reapproval.
2. Choose **Get firm quote**, sign the Textile proof of funds with the payer wallet, and review the exact Celo transaction. SettleNG shows the expected USD₮ debit, cNGN amount, quote expiry, and estimated CELO network fee for the next transaction. Sign the exact allowance if required, then sign the swap.
3. After the swap confirms, choose **Review payout** and sign the contractor transfer. SettleNG checks the receipt and cNGN transfer logs before showing **Paid**. The contractor’s private tracking link opens the same verified receipt.
4. If the wallet window closes or the broadcast result is unclear, reopen the invoice. The workspace looks up the transaction by its reserved Celo nonce. Use **Check transaction** to supply the hash if you have it. A known wallet rejection allows a retry. A different transaction at that nonce sends the invoice to review.

For hosting, run the migration against the hosted database before deploying and configure the same website variables on a Node.js host. Build with `npm run build` and serve with `npm start` on a self-hosted server. Use a dedicated payer wallet so unrelated transactions cannot take its next nonce.

## Agency workspace requests

The homepage’s **Request access** form collects the agency name, contact name, work email, and optional public Celo payer address. Agencies can submit corrected details with the same work email. SettleNG keeps the request history and limits new submissions in a rolling hour using the trusted Vercel client IP or a shared limit on other hosts.

With `DATABASE_URL` set or available in `.env.local`, review the latest request for each of up to 50 contacts. Pass an email to see that contact’s full submission history.

```sh
npm run access-requests
npm run access-requests -- finance@example.com
```

Confirm the payer address with the agency by email before provisioning. Set up a dedicated database and deployment for the agency and share its workspace URL and access key privately. Existing agencies can use **Open workspace** or **Already have access?** to reach the unlock screen.

## X Builder Program

Share [the builder program](https://settlengx.vercel.app/builders) on X. Builders use the linked brand kit and five design skills to create a browser prototype of the invoice, approval, conversion, and receipt flow. The first qualifying entry earns $5. The form records a receipt and submission time, and an exact retry returns the same receipt.

Review entries from earliest to latest with `npm run builder-entries` using the production database connection. Verify the prototype, skill notes, and X handle before recording the first qualifying entry. Use `npm run builder-entries -- winner ENTRY_ID` to record that entry and close submissions. Contact the winner on X and share a private invoice link to arrange the payout.

## Optional payer-side worker

Set `SETTLEMENT_MODE=worker` on the website to queue newly approved invoices for the worker. On the payer’s machine, copy `.env.worker.example` to a private file outside the repo. Use the same database, workspace ID, payer and approver addresses as the website. Set `PAYER_PRIVATE_KEY` for the dedicated settlement wallet, `CELO_ATTRIBUTION_CODE` from Loops, and optionally `CELO_RPC_URL`. Keep the key on the payer’s machine. The wallet pays in USD₮ and uses CELO for gas.

When the payer is ready to settle signed invoices, start the worker from the repo.

```sh
node --env-file="$HOME/.config/settleng/worker.env" --import tsx scripts/worker.ts --execute
```

The worker checks the firm quote against the signed cap, stages tagged transactions before sending them, and reconciles them by hash on restart. A paused payment can be retried from the website. If the swap already confirmed, retry resumes at payout. Stop the worker before starting a browser-wallet payment with the same payer.

## Register the Celo agent and run the pilot

1. Unlock **Agent settings** to check the payer’s Celo USD₮ balance, CELO gas balance, and Loops attribution tag.
2. Choose **Review registration** and sign in the listed payer’s wallet. SettleNG simulates the tagged ERC-8004 transaction, waits for two confirmations, then publishes the verified agent ID at `/agent.json`. If you already signed the registration separately, paste its hash under **Check on Celo**.
3. Share the intake link with an independent contractor and use their genuine invoice. Fund the payer wallet with Celo USD₮ for the conversion and CELO for gas. Follow the four payment steps above.
4. From the paid receipt, collect the verified Textile swap and contractor payout hashes. Paste the relevant hashes in the [Loops Celo checklist](https://www.loops.house/agents-open-for-business/playground/submit) and check the ERC-8004 identity.

The [Agents Open for Business entry](https://www.loops.house/agents-open-for-business/playground/submit) supplied `celo_a3c6fa45e214` and the agent wallet `0xc61bbc0cf5694ef410a578a9833f77c173790450`. The environment templates contain both public values. Every transaction SettleNG prepares for Celo carries the entry’s tag, including registration, allowance changes, the swap, and the payout.

## Verify locally

```sh
npm test
npm run build
npm run typecheck
npm run quote -- 50000
```

The tests use a local database and transaction fixtures. The quote command fetches an unsigned indicative mainnet price. Gas is separate from the USD₮ cap.

To prepare or verify a registration from the terminal, use the hosted HTTPS metadata URL and the same wallet and tag as the workspace.

```sh
node --env-file="$HOME/.config/settleng/worker.env" --import tsx scripts/register.ts https://your-domain.example/agent.json
node --env-file="$HOME/.config/settleng/worker.env" --import tsx scripts/register.ts --verify 0xREGISTRATION_HASH https://your-domain.example/agent.json
```

Check the hash in Agent settings to include the verified registration in the live metadata. [Textile RFQ documentation](https://fx-docs.textilecredit.com/api/v2/rfq.html) · [Celo ERC-8004 documentation](https://docs.celo.org/build/agents/8004)

The browser-wallet flow checks the signed cap before preparing transactions for the payer to sign. The optional payer-side worker executes after the agency signs its cap. Altana’s onchain session limits and revocation are a separate track integration.

## Site assets

Homepage photography is from Pexels. [Desk portrait](https://www.pexels.com/photo/3769021/) · [Design workspace](https://www.pexels.com/photo/4348401/) · [Pexels license](https://www.pexels.com/license/)

Bricolage Grotesque is self-hosted under the [SIL Open Font License](app/fonts/bricolage-OFL.txt).
