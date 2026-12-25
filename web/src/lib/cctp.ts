import crypto from 'node:crypto';
import { DEPLOYMENTS, X402_NETWORK } from './deployments';
import { fetchChainSnapshot, invalidateChainCache, isChainEnabled, mergeSnapshotIntoState, mintAndDepositUsdc } from './chain';
import { appendActivity, appendApiLog, updateState } from './store';

export interface BridgeInput {
  amount: number;
  sourceChain?: 'base-sepolia' | 'ethereum-sepolia' | 'arbitrum-sepolia';
  destinationAddress?: string;
}

const CHAIN_META: Record<string, { label: string; domain: number; explorer: string }> = {
  'base-sepolia': { label: 'Base Sepolia', domain: 6, explorer: 'https://sepolia.basescan.org/tx/' },
  'ethereum-sepolia': { label: 'Ethereum Sepolia', domain: 0, explorer: 'https://sepolia.etherscan.io/tx/' },
  'arbitrum-sepolia': { label: 'Arbitrum Sepolia', domain: 3, explorer: 'https://sepolia.arbiscan.io/tx/' },
};

export async function bridgeUsdc(input: BridgeInput) {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 1) throw new Error('Bridge amount must be at least 1 USDC');
  if (amount > 25_000) throw new Error('Bridge amount exceeds the demo limit of 25,000 USDC');
  const chainKey = input.sourceChain && CHAIN_META[input.sourceChain] ? input.sourceChain : 'base-sepolia';
  const chainMeta = CHAIN_META[chainKey];
  const destination = input.destinationAddress || DEPLOYMENTS.contracts.smartAccount;
  const now = new Date().toISOString();

  const burnDigest = crypto
    .createHash('sha256')
    .update(`cctp:burn:${chainKey}:${destination}:${amount}:${now}:${crypto.randomBytes(8).toString('hex')}`)
    .digest('hex');
  const messageHash = crypto.createHash('sha256').update(`cctp:message:${burnDigest}`).digest('hex');
  const attestation = '0x' + crypto.createHash('sha256').update(`circle-iris-attestation:${messageHash}`).digest('hex');
  const burnTxHash = '0x' + burnDigest;

  let mode: 'onchain' | 'simulated' = 'simulated';
  let depositTxHash: string | undefined;
  let mintTxHash: string | undefined;
  let chainError: string | undefined;

  if (isChainEnabled()) {
    try {
      const res = await mintAndDepositUsdc(amount);
      mintTxHash = res.mintTxHash;
      depositTxHash = res.depositTxHash;
      mode = 'onchain';
    } catch (error) {
      chainError = String(error).slice(0, 160);
      console.error('[cctp] on-chain mint/deposit failed, falling back to simulator:', error);
    }
  }

  const state = updateState((state) => {
    state.balances.USDC = Math.round((state.balances.USDC + amount) * 1e7) / 1e7;
    appendActivity(state, {
      type: 'bridge',
      title: 'CCTP-style bridge completed (simulated burn, real Stellar deposit)',
      detail: `${chainMeta.label} → Stellar • ${amount.toFixed(2)} USDC ${mode === 'onchain' ? 'deposited into SmartAccount on Testnet (simulated EVM burn + attestation)' : 'credited in simulator mode'}`,
      amount,
      currency: 'USDC',
      status: 'success',
      txHash: depositTxHash,
    });
    appendApiLog(state, {
      method: 'POST',
      path: '/api/cctp/bridge',
      status: 201,
      latencyMs: 640 + Math.floor(Math.random() * 400),
      note: `CCTP-style bridge: simulated burn → simulated attestation → real Stellar deposit (${mode})`,
    });
    return state;
  });

  if (mode === 'onchain') {
    invalidateChainCache();
    const snapshot = await fetchChainSnapshot(true);
    if (snapshot) {
      updateState((s) => {
        mergeSnapshotIntoState(s, snapshot);
      });
    }
  }

  return {
    id: `cctp_${crypto.randomBytes(6).toString('hex')}`,
    sourceChain: chainKey,
    sourceChainLabel: chainMeta.label,
    sourceDomain: chainMeta.domain,
    destinationDomain: 27,
    destinationNetwork: X402_NETWORK,
    destinationAddress: destination,
    token: 'USDC',
    amount,
    burnTxHash,
    burnExplorerUrl: `${chainMeta.explorer}${burnTxHash}`,
    messageHash: '0x' + messageHash,
    attestation,
    attestationStatus: 'complete',
    mintTxHash,
    depositTxHash,
    mintExplorerUrl: depositTxHash ? `https://stellar.expert/explorer/testnet/tx/${depositTxHash}` : undefined,
    mode,
    chainError,
    createdAt: now,
    steps: [
      { key: 'burn', label: `Simulated burn on ${chainMeta.label}`, detail: `Simulated DepositForBurn • domain ${chainMeta.domain} → 27 (no EVM transaction is sent)`, status: 'done' },
      { key: 'attest', label: 'Simulated attestation', detail: 'Deterministic sandbox attestation (not a Circle Iris signature)', status: 'done' },
      { key: 'mint', label: 'Receive USDC on Stellar', detail: mode === 'onchain' ? 'Real Testnet deposit into the passkey SmartAccount' : 'Simulated deposit into SmartAccount (RPC offline)', status: 'done' },
    ],
    balances: state.balances,
  };
}
