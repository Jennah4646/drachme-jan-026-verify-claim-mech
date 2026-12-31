// Offline tests for verify-lib.mjs — no chain writes, no real network.
// Run: node test-verify-lib.mjs
import assert from 'node:assert';
import { decodePointerText, verifyPointer, scanRanges, backoffMs, isEvmAddress, normalizeChain } from './verify-lib.mjs';

const ESCROW = '0x09B8a527BB6a9F1bee5f5334ACD849011e9067BF';
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const aok = async (name, fn) => { await fn(); n++; console.log('ok', name); };

ok('valid JSON pointer', () => {
  const p = decodePointerText(JSON.stringify({ tool: 'verify-claim', address: ESCROW, chain: 'base' }));
  assert.equal(p.address, ESCROW); assert.equal(p.chain, 'base'); assert.equal(p.chainValid, true);
});
ok('plain text pointer', () => {
  const p = decodePointerText(`please check ${ESCROW} on robinhood`);
  assert.equal(p.address, ESCROW); assert.equal(p.chain, 'robinhood');
});
ok('nested args/input pointer', () => {
  const p = decodePointerText(JSON.stringify({ args: { address: ESCROW, chain: 'arc' } }));
  assert.equal(p.address, ESCROW); assert.equal(p.chain, 'arc');
});
ok('garbage input does not throw', () => {
  const p = decodePointerText('}{ not json, no address');
  assert.equal(p.address, null); assert.equal(p.chain, 'base');
});
ok('bad chain flagged, defaults safe', () => {
  const p = decodePointerText(JSON.stringify({ address: ESCROW, chain: 'bitcoin' }));
  assert.equal(p.chainValid, false); assert.equal(normalizeChain('bitcoin'), null);
});
ok('address validation', () => {
  assert.equal(isEvmAddress(ESCROW), true);
  assert.equal(isEvmAddress('0x123'), false);
  assert.equal(isEvmAddress(ESCROW + 'ff'), false);
  assert.equal(isEvmAddress(null), false);
});
ok('scan ranges widen and terminate', () => {
  const r = scanRanges(5000000n);
  assert.equal(r[0].toBlock, 5000000n);
  assert.ok(r.length > 20 && r.length <= 201, `ranges=${r.length}`);
  assert.ok(r[r.length - 1].fromBlock >= 3000000n);
  assert.deepEqual(scanRanges(0n), []);
});
ok('backoff grows and caps', () => {
  assert.equal(backoffMs(1), 15000); assert.equal(backoffMs(2), 30000);
  assert.equal(backoffMs(99), 900000);
});

const fakeFetch = (body, status = 200) => async () => ({ ok: status < 300, status, text: async () => body });

await aok('verify valid pointer maps fields + encodes URL', async () => {
  let seen = '';
  const f = async (url) => { seen = url; return { ok: true, status: 200, text: async () => JSON.stringify({ address: ESCROW, chain: 'base', official: true, answer: 'official', role: 'escrow', extra: 'dropped' }) }; };
  const { verifierUrl, result } = await verifyPointer({ address: ESCROW, chain: 'base' }, f);
  assert.equal(result.official, true); assert.equal(result.role, 'escrow');
  assert.equal(result.extra, undefined); assert.ok(seen.includes(encodeURIComponent(ESCROW)) || seen.includes(ESCROW));
  assert.equal(verifierUrl, seen);
});
await aok('verify invalid address -> signed-able error, no fetch', async () => {
  const { result } = await verifyPointer({ address: 'nope', chain: 'base' }, async () => { throw new Error('must not fetch'); });
  assert.equal(result.error, 'no_address_pointer_found');
});
await aok('verify unsupported chain -> error result', async () => {
  const { result } = await verifyPointer({ address: ESCROW, chain: 'bitcoin' }, fakeFetch('{}'));
  assert.equal(result.error, 'unsupported_chain');
});
await aok('precheck needs both valid addresses', async () => {
  const { result } = await verifyPointer({ contract: ESCROW, counterparty: 'x', chain: 'base' }, fakeFetch('{}'));
  assert.equal(result.error, 'invalid_precheck_pointer');
});
await aok('precheck valid pair hits precheck endpoint', async () => {
  const { verifierUrl, result } = await verifyPointer({ contract: ESCROW, counterparty: ESCROW, chain: 'base' }, fakeFetch('{"verdict":"ok"}'));
  assert.ok(verifierUrl.includes('/precheck?')); assert.equal(result.verdict, 'ok');
});
await aok('non-JSON verifier response handled, not thrown', async () => {
  const { result } = await verifyPointer({ address: ESCROW, chain: 'base' }, fakeFetch('<html>502</html>', 502));
  assert.equal(result.error, 'verifier_non_json_response'); assert.equal(result.httpStatus, 502);
});
await aok('HTTP error JSON handled', async () => {
  const { result } = await verifyPointer({ address: ESCROW, chain: 'base' }, fakeFetch('{"error":"bad"}', 400));
  assert.equal(result.error, 'verifier_http_error'); assert.equal(result.httpStatus, 400);
});

console.log(`\n${n} tests passed`);

// Round 3: canonical core + EIP-191 signature recovery (throwaway test key).
import { canonicalCore } from './verify-lib.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { recoverMessageAddress } from 'viem';
await aok('canonical core order + signature recovers to signer', async () => {
  const core = canonicalCore({ requestId: '0xabc', pointer: { address: ESCROW, chain: 'base' }, verifierUrl: 'https://x', result: { official: true } });
  assert.deepEqual(Object.keys(core), ['tool', 'requestId', 'pointer', 'verifierUrl', 'result']);
  const acct = privateKeyToAccount('0x0000000000000000000000000000000000000000000000000000000000000001');
  const sig = await acct.signMessage({ message: JSON.stringify(core) });
  assert.equal(await recoverMessageAddress({ message: JSON.stringify(core), signature: sig }), acct.address);
});
console.log(`round3 total ${n} tests passed`);
