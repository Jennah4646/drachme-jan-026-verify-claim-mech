# Mech 'verify-claim' (Drachme JAN-026)

Pay-per-request Mech on the Olas Mech Marketplace (Base) that checks a claim
pointer against the Timotheia public verifier and returns a **signed** result.

- Mech: [`0x49c00E75fC9908fc36FF2D182536CCc6AE29eCF9`](https://basescan.org/address/0x49c00E75fC9908fc36FF2D182536CCc6AE29eCF9)
- Service: 790 (Olas ServiceRegistryL2, Base), multisig [`0x67Fea089D931aBe551641a3e3A2B1d06A5f6deB6`](https://basescan.org/address/0x67Fea089D931aBe551641a3e3A2B1d06A5f6deB6)
- Operator / result signer: [`0x981bDAA69FE954BbEAeca272A02Cf2144C82FE85`](https://basescan.org/address/0x981bDAA69FE954BbEAeca272A02Cf2144C82FE85)
- Agent instance: [`0xF8Ce7ea78c68A0935cda4A182C23Ec7C9be1caa4`](https://basescan.org/address/0xF8Ce7ea78c68A0935cda4A182C23Ec7C9be1caa4)
- Payment: fixed-price native ETH, maxDeliveryRate 1000000000000 wei (0.000001 ETH) per request
- Marketplace: [`0xf24eE42edA0fc9b33B7D41B06Ee8ccD2Ef7C5020`](https://basescan.org/address/0xf24eE42edA0fc9b33B7D41B06Ee8ccD2Ef7C5020)

## Requirement mapping (task JAN-026)

| Task requirement | Where it is satisfied |
|---|---|
| Register a Mech 'verify-claim' on the Marketplace | Mech `0x49c0…eCF9`, service 790, marketplace above; registration txs in `state.json` |
| Checks a claim pointer against the Timotheia public verifier | `verify-lib.mjs` → `GET /api/v1/verify` (or `/api/v1/precheck` for contract+counterparty) |
| Returns a **signed** result (unsigned text = invalid) | EIP-191 `personal_sign` by the operator wallet over the canonical JSON core; see Output |
| Payable per request | Fixed-price native ETH, 0.000001 ETH max delivery rate |
| Answers requests (deliverable) | Always-on listener `handler.mjs` under systemd; probe proof below |

## Verify in 1 minute (reviewer)

1. Open the mech on Basescan (link above) — service 790, rate 0.000001 ETH.
2. Check the probe delivery tx below: delivery data is JSON with `signer`,
   `signature`, `signedAt`; recovering the EIP-191 signature over
   `JSON.stringify({tool, requestId, pointer, verifierUrl, result})` yields
   the operator wallet `0x981b…FE85`.
3. Re-run the verifier yourself:
   `https://api.timotheia.com/api/v1/verify?address=0x09B8a527BB6a9F1bee5f5334ACD849011e9067BF&chain=base`
   → `official=true, role=escrow`, matching the signed probe result.
4. Or send a fresh marketplace request to the mech with data
   `{"tool":"verify-claim","address":"0x...","chain":"base"}` — the listener
   answers with a signed delivery.

## Tool: verify-claim

Input (request data): JSON bytes, or IPFS multihash of JSON:
`{"tool":"verify-claim","address":"0x...","chain":"base"}`.
`contract` + `counterparty` fields switch to the Timotheia precheck endpoint.
Plain text containing a 0x address is also accepted. Chains: base (default),
robinhood, arc, elysium, solana. Invalid pointers still get a signed error
result (never unsigned silence).

Verifier: `GET https://api.timotheia.com/api/v1/verify?address=&chain=`
(or `/api/v1/precheck?counterparty=&contract=&chain=`).

Output (delivery data): JSON
`{tool, requestId, pointer, verifierUrl, result, signer, signature, signedAt}`
where `signature` is EIP-191 personal_sign by `signer` over the canonical JSON
of `{tool, requestId, pointer, verifierUrl, result}`.

## Probe proof (2026-12-22)

- Request tx: [`0x0e7401b0500904f670f19deb6f9a7239b1ddb832a8bb3e3cabcba4f18236f876`](https://basescan.org/tx/0x0e7401b0500904f670f19deb6f9a7239b1ddb832a8bb3e3cabcba4f18236f876)
  (pointer: Timotheia escrow `0x09B8a527BB6a9F1bee5f5334ACD849011e9067BF`, chain base)
- Delivery tx: [`0x07fefb2ae3f991286463e88bc0b8d63b54d90c997d30426e45c74f4af632a36b`](https://basescan.org/tx/0x07fefb2ae3f991286463e88bc0b8d63b54d90c997d30426e45c74f4af632a36b)
  (result: official=true, role=escrow; signature recovers to the operator wallet)

## Run

`handler.mjs` is a dependency-light Node listener (no Docker): it polls the
mech's undelivered requests, verifies via `verify-lib.mjs`, signs, and
delivers through the service Safe. It runs under systemd
(`drachme-jan026-mech.service`, unit file in this repo, `Restart=always`);
`start.sh` installs/starts that unit. State in `state.json`, delivered ids in
`delivered.json`, logs in `handler.log`. Failed requests back off
exponentially (15s → 15m cap) so one bad request cannot starve new probes.

## Tests

`node test-verify-lib.mjs` — offline unit tests (valid/invalid pointers,
unsupported chain, precheck validation, non-JSON/HTTP verifier responses,
scan ranges, backoff). No chain writes, no network.
