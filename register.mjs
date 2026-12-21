// JAN-026 onchain registration on Base. Resumable via state.json.
// Hard spend cap: SPEND_CAP_WEI total (gas + bond/deposit + probe rate).
import { readFileSync, writeFileSync } from 'node:fs';
import { encodeAbiParameters, keccak256, toBytes, decodeEventLog } from 'viem';
import { publicClient, walletClient, loadState, STATE_PATH, WALLET, SERVICE_MANAGER, SERVICE_REGISTRY,
  MULTISIG_IMPL, MARKETPLACE, FACTORY_NATIVE, ETH_TOKEN, AGENT_ID, MAX_DELIVERY_RATE, SPEND_CAP_WEI,
  managerAbi, registryAbi, marketplaceAbi } from './common.mjs';

const wallet = walletClient();
const state = loadState();
state.steps = state.steps || {};
state.spentWei = state.spentWei || '0';
const save = () => writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
const spent = () => BigInt(state.spentWei);

async function step(name, fn) {
  if (state.steps[name]) { console.log('skip', name, state.steps[name].tx); return state.steps[name]; }
  const balance = await publicClient.getBalance({ address: WALLET });
  console.log(name, 'balance', balance.toString(), 'spent', spent().toString(), 'cap', SPEND_CAP_WEI.toString());
  const { request, value = 0n } = await fn();
  const gas = await publicClient.estimateContractGas({ ...request, account: WALLET });
  const gasPrice = await publicClient.getGasPrice();
  const estCost = gas * gasPrice * 12n / 10n + value; // 1.2x headroom for L1 fee / price move
  console.log(name, 'estGas', gas.toString(), 'gasPrice', gasPrice.toString(), 'estCostWei', estCost.toString());
  if (spent() + estCost > SPEND_CAP_WEI) throw new Error(`STOP: ${name} would exceed spend cap`);
  if (estCost > balance) throw new Error(`STOP: ${name} est cost exceeds balance`);
  const hash = await wallet.writeContract({ ...request, gas: gas * 11n / 10n, maxFeePerGas: 8000000n, maxPriorityFeePerGas: 1000000n });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const cost = receipt.gasUsed * receipt.effectiveGasPrice + (receipt.l1Fee ?? 0n) + value;
  state.spentWei = (spent() + cost).toString();
  state.steps[name] = { tx: hash, gasUsed: receipt.gasUsed.toString(), costWei: cost.toString(), status: receipt.status };
  console.log(name, 'tx', hash, 'gasUsed', receipt.gasUsed.toString(), 'costWei', cost.toString(), 'totalSpent', state.spentWei);
  if (receipt.status !== 'success') { save(); throw new Error(`${name} reverted`); }
  save();
  return { ...state.steps[name], receipt };
}

const metadata = readFileSync(new URL('./metadata.json', import.meta.url), 'utf8');
const configHash = keccak256(toBytes(metadata));
state.configHash = configHash; save();

// 1. create service (bond 1 wei, agent 37, threshold 1)
if (!state.serviceId) {
  const before = await publicClient.readContract({ address: SERVICE_REGISTRY, abi: registryAbi, functionName: 'totalSupply' });
  await step('create', async () => ({ request: { address: SERVICE_MANAGER, abi: managerAbi, functionName: 'create',
    args: [WALLET, ETH_TOKEN, configHash, [AGENT_ID], [[1, 1n]], 1] } }));
  state.serviceId = Number(before + 1n);
  const owner = await publicClient.readContract({ address: SERVICE_REGISTRY, abi: registryAbi, functionName: 'ownerOf', args: [BigInt(state.serviceId)] });
  if (owner.toLowerCase() !== WALLET.toLowerCase()) throw new Error('service owner mismatch: ' + owner);
  save();
}
const serviceId = BigInt(state.serviceId);
console.log('serviceId', state.serviceId);

// 2. activate (security deposit = bond total = 1 wei)
await step('activate', async () => ({ value: 1n, request: { address: SERVICE_MANAGER, abi: managerAbi,
  functionName: 'activateRegistration', args: [serviceId], value: 1n } }));

// 2b. whitelist ourselves as operator (deployed manager requires it even for owner)
import { parseAbi } from 'viem';
const whitelistAbi = parseAbi(['function setOperatorsStatuses(uint256,address[],bool[],bool)']);
await step('whitelistOperator', async () => ({ request: { address: '0x3d77596beb0f130a4415df3D2D8232B3d3D31e44',
  abi: whitelistAbi, functionName: 'setOperatorsStatuses', args: [serviceId, [WALLET], [true], true] } }));

// 3. register agent instance (must differ from operator; bond 1 wei)
const agentInstance = JSON.parse(readFileSync(new URL('./agent-instance.json', import.meta.url), 'utf8')).address;
state.agentInstance = agentInstance; save();
await step('registerAgents', async () => ({ value: 1n, request: { address: SERVICE_MANAGER, abi: managerAbi,
  functionName: 'registerAgents', args: [serviceId, [agentInstance], [AGENT_ID]], value: 1n } }));

// 3b. fund agent instance with delivery gas (8e12 wei, stays ours)
if (!state.steps.fundAgent) {
  const amount = 8000000000000n;
  if (spent() + amount > SPEND_CAP_WEI) throw new Error('STOP: fundAgent exceeds cap');
  const hash = await wallet.sendTransaction({ to: agentInstance, value: amount });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const cost = amount + receipt.gasUsed * receipt.effectiveGasPrice + (receipt.l1Fee ?? 0n);
  state.spentWei = (spent() + cost).toString();
  state.steps.fundAgent = { tx: hash, gasUsed: receipt.gasUsed.toString(), costWei: cost.toString(), status: receipt.status };
  console.log('fundAgent tx', hash, 'costWei', cost.toString(), 'totalSpent', state.spentWei);
  save();
}

// 4. deploy Safe multisig
if (!state.multisig) {
  await step('deploy', async () => ({ request: { address: SERVICE_MANAGER, abi: managerAbi,
    functionName: 'deploy', args: [serviceId, MULTISIG_IMPL, '0x'] } }));
  const svc = await publicClient.readContract({ address: SERVICE_REGISTRY, abi: registryAbi, functionName: 'getService', args: [serviceId] });
  state.multisig = svc[1]; state.serviceState = svc[6]; save();
}
console.log('multisig', state.multisig);

// 5. create mech (fixed-price native, rate 1e12 wei)
if (!state.mech) {
  const payload = encodeAbiParameters([{ type: 'uint256' }], [MAX_DELIVERY_RATE]);
  const r = await step('mechCreate', async () => ({ request: { address: MARKETPLACE, abi: marketplaceAbi,
    functionName: 'create', args: [serviceId, FACTORY_NATIVE, payload] } }));
  for (const log of r.receipt.logs) {
    try { const d = decodeEventLog({ abi: marketplaceAbi, ...log });
      if (d.eventName === 'CreateMech') state.mech = d.args.mech; } catch {}
  }
  save();
}
console.log('mech', state.mech);
console.log('DONE totalSpentWei', state.spentWei, 'balance', (await publicClient.getBalance({ address: WALLET })).toString());
save();
