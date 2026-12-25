import raw from './testnet-deployments.json';
import type { CorridorId, Merchant } from './types';

export interface DeploymentManifest {
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  deployedAt: string;
  note: string;
  contracts: {
    smartAccount: string;
    policySigner: string;
    priceGuard: string;
    x402Escrow: string;
  };
  tokens: {
    USDC: { contractId: string; asset: string; issuer: string; code: string; decimals: number };
    EURC: { contractId: string; asset: string; issuer: string; code: string; decimals: number };
  };
  accounts: Record<string, { publicKey: string; role: string }>;
  passkey: { demo: { publicKeyHex: string; label: string; credentialId: string } };
  policy: { maxTxAmount: string; dailyLimit: string; maxDeviationBps: number; maxStalenessSecs: number };
  merchants: {
    id: string;
    name: string;
    address: string;
    category: string;
    corridor: CorridorId;
    allowlisted: boolean;
  }[];
  feeds: Record<string, { reflector: string; redstone: string }>;
}

const env = {
  smartAccount: process.env.NEXT_PUBLIC_SMART_ACCOUNT_ID,
  policySigner: process.env.NEXT_PUBLIC_POLICY_SIGNER_ID,
  priceGuard: process.env.NEXT_PUBLIC_PRICE_GUARD_ID,
  x402Escrow: process.env.NEXT_PUBLIC_X402_ESCROW_ID,
  usdc: process.env.NEXT_PUBLIC_USDC_SAC_ID,
  eurc: process.env.NEXT_PUBLIC_EURC_SAC_ID,
};

export const DEPLOYMENTS: DeploymentManifest = {
  ...(raw as unknown as DeploymentManifest),
  contracts: {
    smartAccount: env.smartAccount || raw.contracts.smartAccount,
    policySigner: env.policySigner || raw.contracts.policySigner,
    priceGuard: env.priceGuard || raw.contracts.priceGuard,
    x402Escrow: env.x402Escrow || raw.contracts.x402Escrow,
  },
  tokens: {
    ...raw.tokens,
    USDC: { ...raw.tokens.USDC, contractId: env.usdc || raw.tokens.USDC.contractId },
    EURC: { ...raw.tokens.EURC, contractId: env.eurc || raw.tokens.EURC.contractId },
  },
};

export const MERCHANTS: Merchant[] = DEPLOYMENTS.merchants;
export const NETWORK_LABEL = 'Stellar Testnet';
export const NETWORK_PASSPHRASE = process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || DEPLOYMENTS.networkPassphrase;
export const RPC_URL = process.env.NEXT_PUBLIC_STELLAR_RPC_URL || DEPLOYMENTS.rpcUrl;
export const HORIZON_URL = process.env.NEXT_PUBLIC_STELLAR_HORIZON_URL || DEPLOYMENTS.horizonUrl;
export const X402_NETWORK = 'stellar:testnet';

export const CONTRACT_LABELS: Record<keyof DeploymentManifest['contracts'], string> = {
  smartAccount: 'SmartAccount',
  policySigner: 'PolicySigner',
  priceGuard: 'PriceGuard',
  x402Escrow: 'X402Escrow',
};

export function explorerTx(hash?: string): string {
  return hash ? `https://stellar.expert/explorer/testnet/tx/${hash}` : 'https://stellar.expert/explorer/testnet';
}

export function explorerContract(id: string): string {
  return `https://lab.stellar.org/r/testnet/contract/${id}`;
}

export function merchantById(id?: string): Merchant | undefined {
  return MERCHANTS.find((m) => m.id === id);
}
