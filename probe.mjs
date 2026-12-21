// Self-probe: send a verify-claim request to our mech, wait for signed delivery.
import { writeFileSync } from 'node:fs';
import { toBytes, bytesToHex, decodeEventLog, hexToBytes } from 'viem';
import { publicClient, walletClient, loadState, STATE_PATH, MARKETPLACE, PAYMENT_TYPE_NATIVE,
  MAX_DELIVERY_RATE, marketplaceAbi, mechAbi } from './common.mjs';

const state = loadState();
const wallet = walletClient();
const data = bytesToHex(toBytes(JSON.stringify({
  tool: 'verify-claim',
  address: '0x09B8a527BB6a9F1bee5f5334ACD849011e9067BF', // Timotheia escrow on Base
  chain: 'base',
})));
const hash = await wallet.writeContract({ address: MARKETPLACE, abi: marketplaceAbi, functionName: 'request',
  args: [data, MAX_DELIVERY_RATE, PAYMENT_TYPE_NATIVE, state.mech, 300n, '0x'],
  value: MAX_DELIVERY_RATE, maxFeePerGas: 8000000n, maxPriorityFeePerGas: 1000000n });
const receipt = await publicClient.waitForTransactionReceipt({ hash });
let requestId = null;
for (const log of receipt.logs) {
  try { const d = decodeEventLog({ abi: marketplaceAbi, ...log });
    if (d.eventName === 'MarketplaceRequest') requestId = d.args.requestIds[0]; } catch {}
}
const reqCost = receipt.gasUsed * receipt.effectiveGasPrice + (receipt.l1Fee ?? 0n) + MAX_DELIVERY_RATE;
console.log('probe request tx', hash, 'gasUsed', receipt.gasUsed.toString(), 'costWei', reqCost.toString(), 'requestId', requestId);
state.probe = { requestTx: hash, requestId, requestCostWei: reqCost.toString() };
state.spentWei = (BigInt(state.spentWei) + reqCost).toString();
writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));

// wait for Deliver event from mech
const startBlock = receipt.blockNumber;
for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 15000));
  const logs = await publicClient.getLogs({ address: state.mech,
    event: mechAbi.find(e => e.name === 'Deliver'), args: { requestId },
    fromBlock: startBlock, toBlock: 'latest' }).catch(() => []);
  if (logs.length) {
    const delivery = JSON.parse(new TextDecoder().decode(hexToBytes(logs[0].args.deliveryData)));
    console.log('DELIVERED tx', logs[0].transactionHash);
    console.log(JSON.stringify(delivery, null, 2));
    const dReceipt = await publicClient.getTransactionReceipt({ hash: logs[0].transactionHash });
    const dCost = dReceipt.gasUsed * dReceipt.effectiveGasPrice + (dReceipt.l1Fee ?? 0n);
    console.log('delivery gasUsed', dReceipt.gasUsed.toString(), 'costWei', dCost.toString());
    state.probe.deliveryTx = logs[0].transactionHash;
    state.probe.deliveryCostWei = dCost.toString();
    state.probe.delivery = delivery;
    state.spentWei = (BigInt(state.spentWei) + dCost).toString();
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    console.log('totalSpentWei', state.spentWei);
    process.exit(0);
  }
  console.log('waiting delivery...', i);
}
console.error('delivery timeout');
process.exit(1);
