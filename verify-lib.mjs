// Pure verify-claim logic for JAN-026: pointer decoding, input validation,
// Timotheia verifier calls. No keys, no chain writes — unit-testable offline
// by injecting a fetch implementation.
export const CHAINS = ['base', 'robinhood', 'arc', 'elysium', 'solana'];
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;

export function isEvmAddress(v) { return typeof v === 'string' && EVM_ADDR.test(v.trim()); }

export function normalizeChain(v) {
  const c = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return CHAINS.includes(c) ? c : null;
}

// Decode request bytes (already IPFS-resolved by the handler when needed)
// into a claim pointer. Never throws on malformed input.
export function decodePointerText(text) {
  let obj = null;
  try { obj = JSON.parse(text); } catch {}
  const src = obj && typeof obj === 'object' ? { ...obj, ...(obj.args || {}), ...(obj.input || {}) } : {};
  const prompt = typeof src.prompt === 'string' ? src.prompt : text;
  const pick = (...vals) => vals.find(v => typeof v === 'string' && v.trim()) || null;
  const addrMatch = (pick(src.address, src.contract, src.counterparty, src.pointer) || prompt || '').match(/0x[0-9a-fA-F]{40}/);
  const chainMatch = (typeof src.chain === 'string' ? src.chain : prompt || '').match(/\b(base|robinhood|arc|elysium|solana)\b/i);
  return {
    raw: String(text).slice(0, 500),
    address: addrMatch ? addrMatch[0] : null,
    contract: pick(src.contract),
    counterparty: pick(src.counterparty),
    chain: normalizeChain(src.chain) || (chainMatch ? chainMatch[1].toLowerCase() : 'base'),
    chainValid: src.chain === undefined || normalizeChain(src.chain) !== null,
  };
}

async function fetchJson(fetchImpl, url) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  let json = null;
  try { json = JSON.parse(body); } catch {}
  if (json === null) {
    return { error: 'verifier_non_json_response', httpStatus: r.status, bodyPreview: body.slice(0, 200) };
  }
  if (!r.ok) return { error: 'verifier_http_error', httpStatus: r.status, verifier: json };
  return json;
}

// Returns { verifierUrl, result }. Invalid pointers produce a signed-able
// error result instead of throwing, so the mech always answers with a
// signed result (task validity rule) rather than unsigned silence.
export async function verifyPointer(pointer, fetchImpl = fetch) {
  const chain = normalizeChain(pointer.chain);
  if (!chain) {
    return { verifierUrl: null, result: { error: 'unsupported_chain', chain: pointer.chain ?? null, supported: CHAINS } };
  }
  if (pointer.contract || pointer.counterparty) {
    if (!isEvmAddress(pointer.contract) || !isEvmAddress(pointer.counterparty)) {
      return { verifierUrl: null, result: { error: 'invalid_precheck_pointer', hint: 'contract and counterparty must both be 0x addresses' } };
    }
    const url = 'https://api.timotheia.com/api/v1/precheck?' + new URLSearchParams({
      counterparty: pointer.counterparty, contract: pointer.contract, chain,
    });
    return { verifierUrl: url, result: await fetchJson(fetchImpl, url) };
  }
  if (!isEvmAddress(pointer.address)) {
    return { verifierUrl: null, result: { error: 'no_address_pointer_found', hint: 'send JSON {address, chain} or plain text with a 0x address' } };
  }
  const url = 'https://api.timotheia.com/api/v1/verify?' + new URLSearchParams({ address: pointer.address, chain });
  const j = await fetchJson(fetchImpl, url);
  if (j.error) return { verifierUrl: url, result: j };
  const { address, official, answer, role, label, generation, fundable, acceptsNewDeals, explorerUrl } = j;
  return { verifierUrl: url, result: { address, chain: j.chain ?? chain, official, answer, role, label, generation, fundable, acceptsNewDeals, explorerUrl } };
}

// Block ranges to scan for a Request event, newest first. Widens beyond the
// original 200k blocks so an older undelivered request is still found;
// bounded so a missing request terminates instead of scanning forever.
export function scanRanges(headBlock, maxBlocks = 2000000n, chunk = 10000n) {
  const ranges = [];
  const floor = headBlock > maxBlocks ? headBlock - maxBlocks : 0n;
  for (let end = headBlock; end > floor && end > 0n; end -= chunk) {
    const from = end - (chunk - 1n) > floor ? end - (chunk - 1n) : floor + 1n;
    ranges.push({ fromBlock: from > 0n ? from : 0n, toBlock: end });
    if (from <= floor + 1n) break;
  }
  return ranges;
}

// Exponential backoff per failed request id: 15s, 30s, 60s ... capped 15m,
// so one bad request cannot spin the loop or starve newer probes.
export function backoffMs(failures) {
  return Math.min(15000 * 2 ** Math.max(0, failures - 1), 15 * 60 * 1000);
}

// Canonical signed core: exactly the fields the EIP-191 signature covers,
// in fixed order, so a reviewer can reconstruct and recover the signer.
export function canonicalCore({ requestId, pointer, verifierUrl, result }) {
  return {
    tool: 'verify-claim', requestId,
    pointer: { address: pointer.address ?? null, contract: pointer.contract ?? null, counterparty: pointer.counterparty ?? null, chain: pointer.chain },
    verifierUrl, result,
  };
}
