import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.cwd();
export const MANIFEST_PATH = path.join(ROOT, 'deployments', 'testnet.json');
export const API_BASE = (process.env.ORBITALPAY_API_URL || 'http://localhost:3000').replace(/\/$/, '');

/** Loads web/.env.local into process.env without overriding explicit shell vars. */
export function loadWebEnv(): void {
  const envPath = path.join(ROOT, 'web', '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export interface Manifest {
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  contracts: { smartAccount: string; policySigner: string; priceGuard: string; x402Escrow: string };
  tokens: { USDC: { contractId: string; asset: string; issuer: string; code: string }; EURC: { contractId: string; asset: string; issuer: string; code: string } };
  accounts: Record<'owner' | 'merchant' | 'supplier' | 'deployer', { publicKey: string; secretKey: string; role: string }>;
  passkey: { demo: { publicKeyHex: string; d: string; x: string; y: string; label: string; credentialId: string } };
  policy: { maxTxAmount: string; dailyLimit: string; maxDeviationBps: number; maxStalenessSecs: number };
  merchants: { id: string; name: string; address: string; category: string; corridor: string; allowlisted: boolean }[];
  feeds: Record<string, { reflector: string; redstone: string }>;
}

export function readManifest(): Manifest {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Missing ${MANIFEST_PATH}. Run "npm run deploy:testnet" first.`);
  }
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as Manifest;
}

export async function api<T>(route: string, init?: RequestInit, timeoutMs = 180_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${route}`, {
      ...init,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // keep text for error message
    }
    if (!res.ok) {
      const message =
        data && typeof data === 'object' && 'error' in data
          ? String((data as { error: unknown }).error)
          : `HTTP ${res.status}: ${text.slice(0, 180)}`;
      throw new Error(message);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function serverReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/anchor/info`, { signal: AbortSignal.timeout(4000) });
    return res.ok;
  } catch {
    return false;
  }
}

export function log(icon: string, message: string): void {
  console.log(`${icon} ${message}`);
}

export function shortHash(hash?: string, head = 8, tail = 6): string {
  if (!hash) return '—';
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}
