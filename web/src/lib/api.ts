import type {
  AgentRun,
  AgentRunInput,
  CorridorId,
  Invoice,
  OrbitalStatus,
  Payout,
  ScenarioId,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // ignore empty bodies
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export interface StatusResponse extends OrbitalStatus {
  txHashes?: string[];
  warning?: string;
}

export function fetchStatus(): Promise<OrbitalStatus> {
  return request<OrbitalStatus>('/api/stellar/status');
}

export function runAgentRequest(input: AgentRunInput): Promise<AgentRun> {
  return request<AgentRun>('/api/agent/execute', { method: 'POST', body: JSON.stringify(input) });
}

export function updatePolicyRequest(patch: {
  maxTxAmount?: number;
  dailyLimit?: number;
  maxDeviationBps?: number;
  maxStalenessSecs?: number;
  allowlist?: Record<string, boolean>;
}): Promise<StatusResponse> {
  return request<StatusResponse>('/api/policy', { method: 'POST', body: JSON.stringify(patch) });
}

export function toggleOracleRequest(stale: boolean): Promise<StatusResponse> {
  return request<StatusResponse>('/api/oracle', { method: 'POST', body: JSON.stringify({ stale }) });
}

export function refreshOracleFeedsRequest(): Promise<StatusResponse> {
  return request<StatusResponse>('/api/oracle', { method: 'POST', body: JSON.stringify({ refreshAll: true }) });
}

export function registerPasskeyRequest(payload: {
  publicKeyHex: string;
  label: string;
  credentialId: string;
  transports?: string[];
}): Promise<StatusResponse & { passkey?: unknown }> {
  return request<StatusResponse & { passkey?: unknown }>('/api/passkey/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface DisburseResponse {
  payout: Payout;
  sep24: Record<string, unknown>;
  receipt: Record<string, unknown>;
  withdrawTxHash?: string;
  warning?: string;
  mode?: 'onchain' | 'simulated';
}

export function disburseRequest(payload: {
  corridor: CorridorId;
  phone: string;
  amountUsdc: number;
  invoiceId?: string;
  merchantName?: string;
}): Promise<DisburseResponse> {
  return request<DisburseResponse>('/api/anchor/disburse', { method: 'POST', body: JSON.stringify(payload) });
}

export interface BridgeResult {
  id: string;
  sourceChain: string;
  sourceChainLabel: string;
  sourceDomain: number;
  destinationDomain: number;
  destinationNetwork: string;
  destinationAddress: string;
  token: string;
  amount: number;
  burnTxHash: string;
  burnExplorerUrl: string;
  messageHash: string;
  attestation: string;
  attestationStatus: string;
  mintTxHash?: string;
  depositTxHash?: string;
  mintExplorerUrl?: string;
  mode: 'onchain' | 'simulated';
  createdAt: string;
  steps: { key: string; label: string; detail: string; status: string }[];
}

export function bridgeRequest(payload: { amount: number; sourceChain: string }): Promise<BridgeResult> {
  return request<BridgeResult>('/api/cctp/bridge', { method: 'POST', body: JSON.stringify(payload) });
}

export interface CreateInvoiceResponse {
  invoice: Invoice;
  paymentRequirements: Record<string, unknown>;
  challengeUrl: string;
  payUrl?: string;
  curl: string;
}

export function createInvoiceRequest(payload: {
  merchantId?: string;
  amount: number;
  currency?: 'USDC' | 'EURC';
  description?: string;
  corridor?: CorridorId;
  recipientPhone?: string;
}): Promise<CreateInvoiceResponse> {
  return request<CreateInvoiceResponse>('/api/x402/invoice', { method: 'POST', body: JSON.stringify(payload) });
}

export type { ScenarioId };

export interface BrowserPrepareResponse {
  invoice: Invoice;
  digestHex: string;
  nonce: number;
  fxPair: string;
  expectedRate: number;
  amountStroops: string;
  tokenContractId: string;
  passkeyPublicKeyHex: string;
  passkeyLabel: string;
  oracleFresh: boolean;
  expiresAt: string;
}

export function browserPaymentPrepareRequest(payload: {
  passkeyPublicKeyHex: string;
  merchantId?: string;
  amount: number;
  currency?: 'USDC' | 'EURC';
  corridor?: CorridorId;
  recipientPhone?: string;
  memo?: string;
}): Promise<BrowserPrepareResponse> {
  return request<BrowserPrepareResponse>('/api/agent/browser-payment', {
    method: 'POST',
    body: JSON.stringify({ action: 'prepare', ...payload }),
  });
}

export function browserPaymentSubmitRequest(payload: {
  invoiceId: string;
  passkeyPublicKeyHex: string;
  assertion: { authenticator_data: string; client_data_json: string; signature: string };
}): Promise<AgentRun> {
  return request<AgentRun>('/api/agent/browser-payment', {
    method: 'POST',
    body: JSON.stringify({ action: 'submit', ...payload }),
  });
}
