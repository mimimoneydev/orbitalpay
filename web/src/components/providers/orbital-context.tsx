'use client';

import * as React from 'react';
import { toast } from 'sonner';
import {
  bridgeRequest,
  createInvoiceRequest,
  disburseRequest,
  fetchStatus,
  refreshOracleFeedsRequest,
  registerPasskeyRequest,
  runAgentRequest,
  toggleOracleRequest,
  updatePolicyRequest,
  type BridgeResult,
  type CreateInvoiceResponse,
  type DisburseResponse,
  type StatusResponse,
} from '@/lib/api';
import type { AgentRun, AgentRunInput, CorridorId, OrbitalStatus, Payout } from '@/lib/types';
import { ReceiptModal } from '@/components/shared/ReceiptModal';

interface OrbitalContextValue {
  status: OrbitalStatus | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<OrbitalStatus | null>;
  runScenario: (input: AgentRunInput) => Promise<AgentRun>;
  updatePolicy: (patch: Parameters<typeof updatePolicyRequest>[0]) => Promise<StatusResponse>;
  setAllowlist: (merchantId: string, allowed: boolean) => Promise<StatusResponse>;
  setStaleMode: (stale: boolean) => Promise<StatusResponse>;
  refreshFeeds: () => Promise<StatusResponse>;
  registerPasskey: (payload: Parameters<typeof registerPasskeyRequest>[0]) => Promise<StatusResponse>;
  disburse: (payload: { corridor: CorridorId; phone: string; amountUsdc: number }) => Promise<DisburseResponse>;
  bridge: (payload: { amount: number; sourceChain: string }) => Promise<BridgeResult>;
  createInvoice: (payload: Parameters<typeof createInvoiceRequest>[0]) => Promise<CreateInvoiceResponse>;
  openReceipt: (payout: Payout) => void;
  closeReceipt: () => void;
}

const OrbitalContext = React.createContext<OrbitalContextValue | null>(null);

function looksLikeStatus(value: unknown): value is OrbitalStatus {
  return Boolean(value && typeof value === 'object' && 'policy' in value && 'balances' in value && 'oracle' in value);
}

export function OrbitalProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = React.useState<OrbitalStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [receiptPayout, setReceiptPayout] = React.useState<Payout | null>(null);

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await fetchStatus();
      setStatus(next);
      setError(null);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach OrbitalPay API');
      return null;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 25_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const adopt = React.useCallback((response: StatusResponse) => {
    if (looksLikeStatus(response)) {
      setStatus(response);
    }
    return response;
  }, []);

  const runScenario = React.useCallback(
    async (input: AgentRunInput) => {
      const run = await runAgentRequest(input);
      void refresh();
      return run;
    },
    [refresh],
  );

  const updatePolicy = React.useCallback(
    async (patch: Parameters<typeof updatePolicyRequest>[0]) => {
      const res = adopt(await updatePolicyRequest(patch));
      if (res.warning) toast.warning('Applied in simulator mode', { description: res.warning });
      return res;
    },
    [adopt],
  );

  const setAllowlist = React.useCallback(
    async (merchantId: string, allowed: boolean) => updatePolicy({ allowlist: { [merchantId]: allowed } }),
    [updatePolicy],
  );

  const setStaleMode = React.useCallback(
    async (stale: boolean) => {
      const res = adopt(await toggleOracleRequest(stale));
      if (res.warning) toast.warning('Oracle flag applied in simulator mode', { description: res.warning });
      return res;
    },
    [adopt],
  );

  const refreshFeeds = React.useCallback(async () => {
    const res = adopt(await refreshOracleFeedsRequest());
    if (res.warning) toast.warning('Oracle refresh applied in simulator mode', { description: res.warning });
    return res;
  }, [adopt]);

  const registerPasskey = React.useCallback(
    async (payload: Parameters<typeof registerPasskeyRequest>[0]) => {
      const res = adopt(await registerPasskeyRequest(payload));
      if (res.warning) toast.warning('Passkey stored locally', { description: res.warning });
      return res;
    },
    [adopt],
  );

  const disburse = React.useCallback(
    async (payload: { corridor: CorridorId; phone: string; amountUsdc: number }) => {
      const res = await disburseRequest(payload);
      void refresh();
      return res;
    },
    [refresh],
  );

  const bridge = React.useCallback(
    async (payload: { amount: number; sourceChain: string }) => {
      const res = await bridgeRequest(payload);
      void refresh();
      return res;
    },
    [refresh],
  );

  const createInvoice = React.useCallback(async (payload: Parameters<typeof createInvoiceRequest>[0]) => {
    const res = await createInvoiceRequest(payload);
    void refresh();
    return res;
  }, [refresh]);

  const value: OrbitalContextValue = {
    status,
    loading,
    refreshing,
    error,
    refresh,
    runScenario,
    updatePolicy,
    setAllowlist,
    setStaleMode,
    refreshFeeds,
    registerPasskey,
    disburse,
    bridge,
    createInvoice,
    openReceipt: setReceiptPayout,
    closeReceipt: () => setReceiptPayout(null),
  };

  return (
    <OrbitalContext.Provider value={value}>
      {children}
      <ReceiptModal payout={receiptPayout} open={Boolean(receiptPayout)} onClose={() => setReceiptPayout(null)} />
    </OrbitalContext.Provider>
  );
}

export function useOrbital(): OrbitalContextValue {
  const ctx = React.useContext(OrbitalContext);
  if (!ctx) throw new Error('useOrbital must be used inside OrbitalProvider');
  return ctx;
}
