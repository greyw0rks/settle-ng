# SettleNG

SettleNG lets agencies pay Nigerian contractors in naira-denominated stablecoins from a USD₮ balance. The agency sets a spending cap in USD₮, and the contractor receives the exact invoiced amount in cNGN on Celo.

[Live app](https://settlengx.vercel.app/) · [Demo video](https://youtu.be/BQguj3vSdvg) · [Request agency access](https://settlengx.vercel.app/request-access)

## How it works

1. The contractor submits an invoice and Celo wallet address through a private link from the agency.
2. The agency approves the recipient, the exact cNGN amount, a maximum USD₮ spend, and an expiry.
3. SettleNG requests a firm quote from Textile FX. When the quote fits the signed cap, the agency can sign the conversion and payout from its wallet.
4. SettleNG verifies the cNGN transfer onchain and adds the receipt to the contractor’s tracking link.

## Celo mainnet proof

On December 1, 2026, the SettleNG wallet spent **5.046469 USD₮**, including the Textile FX fee, and delivered **7,300 cNGN** to the invoice recipient. The conversion and payout both carry the ERC-8021 attribution tag `celo_a3c6fa45e214`.

- [Textile FX conversion](https://celoscan.io/tx/0x06ff4b5ec7cb529d0157433f674c03db5dc303a1f2f6d6bbaa39696e204d7d44)
- [cNGN payout](https://celoscan.io/tx/0x5e61dcf26b5e9eab77d141363a5aee02bba6ba152d47f3624b0ac0f327e60871)
- [ERC-8004 registration for agent #10185](https://celoscan.io/tx/0x50c7f5d1a35ad461c216a9af17acecbdd992843c4544b351d44b8f898993cf23)
