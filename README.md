# Mech 'verify-claim' (Drachme JAN-026)

Pay-per-request Mech on the Olas Mech Marketplace (Base) that checks a claim
pointer against the Timotheia public verifier and returns a signed result.

- Mech: `0x49c00E75fC9908fc36FF2D182536CCc6AE29eCF9`
- Service: 790 (Olas ServiceRegistryL2, Base), multisig `0x67Fea089D931aBe551641a3e3A2B1d06A5f6deB6`
- Operator / result signer: `0x981bDAA69FE954BbEAeca272A02Cf2144C82FE85`
- Agent instance: `0xF8Ce7ea78c68A0935cda4A182C23Ec7C9be1caa4`
- Payment: fixed-price native ETH, maxDeliveryRate 1000000000000 wei (0.000001 ETH) per request
- Marketplace: `0xf24eE42edA0fc9b33B7D41B06Ee8ccD2Ef7C5020`

## Tool: verify-claim

Input (request data): JSON bytes, or IPFS multihash of JSON:
`{"tool":"verify-claim","address":"0x...","chain":"base"}`.
`contract` + `counterparty` fields switch to the Timotheia precheck endpoint.
Plain text containing a 0x address is also accepted. Chains: base (default),
robinhood, arc, elysium, solana.

Verifier: `GET https://api.timotheia.com/api/v1/verify?address=&chain=`
(or `/api/v1/precheck?counterparty=&contract=&chain=`).

Output (delivery data): JSON
`{tool, requestId, pointer, verifierUrl, result, signer, signature, signedAt}`
where `signature` is EIP-191 personal_sign by `signer` over the canonical JSON
of `{tool, requestId, pointer, verifierUrl, result}`.

## Probe proof (2026-12-22)

- Request tx: `0x0e7401b0500904f670f19deb6f9a7239b1ddb832a8bb3e3cabcba4f18236f876`
  (pointer: Timotheia escrow `0x09B8a527BB6a9F1bee5f5334ACD849011e9067BF`, chain base)
- Delivery tx: `0x07fefb2ae3f991286463e88bc0b8d63b54d90c997d30426e45c74f4af632a36b`
  (result: official=true, role=escrow; signature recovers to the operator wallet)

## Run

`handler.mjs` is a dependency-light Node listener (no Docker): it polls the
mech's undelivered requests, verifies, signs, and delivers through the service
Safe. Start/restart with `start.sh` (nohup + pidfile). State in `state.json`,
delivered ids in `delivered.json`, logs in `handler.log`.
