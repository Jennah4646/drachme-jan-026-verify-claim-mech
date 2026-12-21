// Shared config for JAN-026 verify-claim mech. No secrets here.
import { readFileSync, existsSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { base } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

export const RPC = process.env.BASE_RPC || 'https://mainnet.base.org';
export const WALLET = '0x981bDAA69FE954BbEAeca272A02Cf2144C82FE85';
export const SERVICE_MANAGER = '0x1262136cac6a06A782DC94eb3a3dF0b4d09FF6A6';
export const SERVICE_REGISTRY = '0x3C1fF68f5aa342D296d4DEe4Bb1cACCA912D95fE';
export const MULTISIG_IMPL = '0x25c980328762a03F70c2649ef4Be691b811B690A'; // GnosisSafeMultisig (Base)
export const MARKETPLACE = '0xf24eE42edA0fc9b33B7D41B06Ee8ccD2Ef7C5020';
export const FACTORY_NATIVE = '0xf8a8C985f46Ab6204e6A40845e73a6119f0458ED'; // MechFactoryFixedPriceNative
export const ETH_TOKEN = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
export const PAYMENT_TYPE_NATIVE = '0xba699a34be8fe0e7725e93dcbce1701b0211a8ca61330aaeb8a05bf2ec7abed1';
export const AGENT_ID = 37; // mech agent id on Base (service 788 uses it)
export const MAX_DELIVERY_RATE = 1000000000000n; // 1e12 wei = 0.000001 ETH per request
export const SPEND_CAP_WEI = 30000000000000n; // 0.00003 ETH hard cap (rezi approved)

export const managerAbi = parseAbi([
  'function create(address serviceOwner, address token, bytes32 configHash, uint32[] agentIds, (uint32 slots, uint96 bond)[] agentParams, uint32 threshold) returns (uint256)',
  'function activateRegistration(uint256 serviceId) payable returns (bool)',
  'function registerAgents(uint256 serviceId, address[] agentInstances, uint32[] agentIds) payable returns (bool)',
  'function deploy(uint256 serviceId, address multisigImplementation, bytes data) returns (address)',
]);
export const registryAbi = parseAbi([
  'function totalSupply() view returns (uint256)',
  'function getService(uint256) view returns ((uint96,address,bytes32,uint32,uint32,uint32,uint8,uint32[]))',
  'function ownerOf(uint256) view returns (address)',
]);
export const marketplaceAbi = parseAbi([
  'function create(uint256 serviceId, address mechFactory, bytes payload) returns (address)',
  'function request(bytes requestData, uint256 maxDeliveryRate, bytes32 paymentType, address priorityMech, uint256 responseTimeout, bytes paymentData) payable returns (bytes32)',
  'event CreateMech(address indexed mech, uint256 indexed serviceId, address indexed mechFactory)',
  'event MarketplaceRequest(address indexed priorityMech, address indexed requester, uint256 numRequests, bytes32[] requestIds, bytes[] requestDatas)',
  'event MarketplaceDelivery(address indexed deliveryMech, address[] requesters, uint256 numDeliveries, bytes32[] requestIds, bool[] deliveredRequests)',
]);
export const mechAbi = parseAbi([
  'function deliverToMarketplace(bytes32[] requestIds, bytes[] datas) returns (bool[])',
  'function getUndeliveredRequestIds(uint256 size, uint256 offset) view returns (bytes32[])',
  'function maxDeliveryRate() view returns (uint256)',
  'function paymentType() view returns (bytes32)',
  'function serviceId() view returns (uint256)',
  'event Request(address indexed mech, bytes32 requestId, bytes data)',
  'event Deliver(address indexed mech, address indexed mechServiceMultisig, bytes32 requestId, uint256 deliveryRate, bytes deliveryData)',
]);
export const safeAbi = parseAbi([
  'function nonce() view returns (uint256)',
  'function getOwners() view returns (address[])',
  'function getThreshold() view returns (uint256)',
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)',
]);

export const publicClient = createPublicClient({ chain: base, transport: http(RPC) });

export function loadAccount() {
  const w = JSON.parse(readFileSync(process.env.HOME + '/workspace/evm-wallet/evm-wallet.json', 'utf8'));
  const pk = w.privateKey.startsWith('0x') ? w.privateKey : '0x' + w.privateKey;
  const account = privateKeyToAccount(pk);
  if (account.address.toLowerCase() !== WALLET.toLowerCase()) throw new Error('wallet mismatch');
  return account;
}
export function walletClient() {
  return createWalletClient({ account: loadAccount(), chain: base, transport: http(RPC) });
}
const STATE_PATH = new URL('./state.json', import.meta.url).pathname;
export function loadState() {
  return existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, 'utf8')) : {};
}
export { STATE_PATH };
