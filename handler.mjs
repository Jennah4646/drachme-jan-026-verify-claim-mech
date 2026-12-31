// JAN-026 verify-claim mech listener (no Docker).
// Watches the mech's undelivered requests, checks the claim pointer against the
// Timotheia public verifier, signs the result, delivers via the service Safe.
// Restart: see LOG.md / README.md in this directory.
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { encodeFunctionData, keccak256, toBytes, hexToBytes, bytesToHex, hashTypedData } from 'viem';
import { publicClient, walletClient, loadAccount, loadState, mechAbi, safeAbi, WALLET } from './common.mjs';
import { decodePointerText, verifyPointer, scanRanges, backoffMs } from './verify-lib.mjs';

const state = loadState();
if (!state.mech || !state.multisig) { console.error('state.json missing mech/multisig; run register.mjs first'); process.exit(1); }
const MECH = state.mech, MULTISIG = state.multisig;
const account = loadAccount(); // operator wallet: signs the result
// Agent instance EOA: Safe owner, signs + sends delivery tx (needs gas)
import { privateKeyToAccount } from 'viem/accounts';
import { createWalletClient, http } from 'viem';
import { base } from 'viem/chains';
import { RPC } from './common.mjs';
const agentKey = JSON.parse(readFileSync(new URL('./agent-instance.json', import.meta.url), 'utf8'));
const agentAccount = privateKeyToAccount(agentKey.privateKey);
const wallet = createWalletClient({ account: agentAccount, chain: base, transport: http(RPC) });
const DONE_PATH = new URL('./delivered.json', import.meta.url).pathname;
const done = existsSync(DONE_PATH) ? new Set(JSON.parse(readFileSync(DONE_PATH, 'utf8'))) : new Set();
const log = (...a) => { const s = new Date().toISOString() + ' ' + a.join(' '); console.log(s); appendFileSync(new URL('./handler.log', import.meta.url).pathname, s + '\n'); };

async function fetchRequestData(requestId) {
  // Request event on the mech contract carries the raw data blob.
  // Scan newest-first up to 2,000,000 blocks (~46 days on Base) so an older
  // undelivered request is still found; bounded, never scans forever.
  const block = await publicClient.getBlockNumber();
  for (const { fromBlock, toBlock } of scanRanges(block)) {
    const logs = await publicClient.getLogs({
      address: MECH, event: mechAbi.find(e => e.name === 'Request'),
      args: { requestId }, fromBlock, toBlock,
    }).catch(() => []);
    if (logs.length) return logs[logs.length - 1].args.data;
  }
  return null;
}

async function decodePointer(dataHex) {
  let bytes = hexToBytes(dataHex);
  // IPFS multihash (sha2-256, 34 bytes starting 0x1220) -> fetch JSON from gateway
  if (bytes.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20) {
    const { default: bs58 } = await import('bs58').catch(() => ({ default: null }));
    if (bs58) {
      const cid = bs58.encode(bytes);
      for (const gw of ['https://gateway.autonolas.tech/ipfs/', 'https://ipfs.io/ipfs/', 'https://cloudflare-ipfs.com/ipfs/']) {
        try { const r = await fetch(gw + cid, { signal: AbortSignal.timeout(10000) }); if (r.ok) { bytes = new Uint8Array(await r.arrayBuffer()); break; } } catch {}
      }
    }
  }
  const text = new TextDecoder().decode(bytes);
  return decodePointerText(text);
}

async function verify(pointer) {
  // Validation, URL-encoding and non-JSON handling live in verify-lib.mjs;
  // invalid pointers return a signed-able error result, never a throw.
  return verifyPointer(pointer);
}

async function deliver(requestId, deliveryDataHex) {
  const data = encodeFunctionData({ abi: mechAbi, functionName: 'deliverToMarketplace', args: [[requestId], [deliveryDataHex]] });
  const nonce = await publicClient.readContract({ address: MULTISIG, abi: safeAbi, functionName: 'nonce' });
  const safeTx = { to: MECH, value: 0n, data, operation: 0, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n,
    gasToken: '0x0000000000000000000000000000000000000000', refundReceiver: '0x0000000000000000000000000000000000000000', nonce };
  const signature = await agentAccount.signTypedData({
    domain: { chainId: 8453, verifyingContract: MULTISIG },
    types: { SafeTx: [
      { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' },
      { name: 'operation', type: 'uint8' }, { name: 'safeTxGas', type: 'uint256' }, { name: 'baseGas', type: 'uint256' },
      { name: 'gasPrice', type: 'uint256' }, { name: 'gasToken', type: 'address' },
      { name: 'refundReceiver', type: 'address' }, { name: 'nonce', type: 'uint256' } ] },
    primaryType: 'SafeTx', message: safeTx,
  });
  const hash = await wallet.writeContract({ address: MULTISIG, abi: safeAbi, functionName: 'execTransaction',
    args: [safeTx.to, safeTx.value, safeTx.data, safeTx.operation, safeTx.safeTxGas, safeTx.baseGas, safeTx.gasPrice, safeTx.gasToken, safeTx.refundReceiver, signature],
    maxFeePerGas: 8000000n, maxPriorityFeePerGas: 1000000n });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, gasUsed: receipt.gasUsed, effectiveGasPrice: receipt.effectiveGasPrice, status: receipt.status };
}

async function processOne(requestId) {
  const dataHex = await fetchRequestData(requestId);
  if (!dataHex) { log('no request data found for', requestId); return false; }
  const pointer = await decodePointer(dataHex);
  const { verifierUrl, result } = await verify(pointer);
  const core = { tool: 'verify-claim', requestId, pointer: { address: pointer.address, contract: pointer.contract, counterparty: pointer.counterparty, chain: pointer.chain }, verifierUrl, result };
  const signature = await account.signMessage({ message: JSON.stringify(core) });
  const delivery = { ...core, signer: WALLET, signature, signedAt: new Date().toISOString() };
  const deliveryHex = bytesToHex(toBytes(JSON.stringify(delivery)));
  const tx = await deliver(requestId, deliveryHex);
  log('delivered', requestId, 'tx', tx.hash, 'gas', tx.gasUsed.toString(), 'status', tx.status);
  return tx.status === 'success';
}

log('verify-claim mech listener up; mech', MECH, 'multisig', MULTISIG, 'service', String(state.serviceId));
const failures = new Map(); // requestId -> {count, nextTryAt}
while (true) {
  try {
    const ids = await publicClient.readContract({ address: MECH, abi: mechAbi, functionName: 'getUndeliveredRequestIds', args: [0n, 0n] });
    for (const id of ids) {
      if (done.has(id)) continue;
      const f = failures.get(id);
      if (f && Date.now() < f.nextTryAt) continue; // backing off, don't starve new probes
      log('processing', id);
      let ok = false;
      try { ok = await processOne(id); } catch (e) { log('process error', id, e.shortMessage || e.message); }
      if (ok) { done.add(id); failures.delete(id); writeFileSync(DONE_PATH, JSON.stringify([...done], null, 2)); }
      else {
        const count = (f?.count || 0) + 1;
        const wait = backoffMs(count);
        failures.set(id, { count, nextTryAt: Date.now() + wait });
        log('will retry', id, 'attempt', count, 'in', Math.round(wait / 1000) + 's');
      }
    }
  } catch (e) { log('loop error', e.shortMessage || e.message); }
  await new Promise(r => setTimeout(r, 15000));
}
