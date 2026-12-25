'use client';

import * as React from 'react';
import { CheckCircle2, ExternalLink, Fingerprint, KeyRound, Loader2, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DEPLOYMENTS, explorerContract } from '@/lib/deployments';
import { formatTime, shortAddress } from '@/lib/format';
import { createBrowserPasskey } from '@/lib/passkey';

export function PasskeyCard() {
  const { status, registerPasskey, refresh } = useOrbital();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const passkeys = status?.passkeys ?? [];
  const chain = status?.chain;

  const createPasskey = async () => {
    setBusy(true);
    setError(null);
    try {
      const label = `OrbitalPay ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
      const created = await createBrowserPasskey(label);
      await registerPasskey({
        publicKeyHex: created.publicKeyHex,
        label,
        credentialId: created.credentialId,
        transports: created.transports,
      });
      toast.success('Passkey wallet created', {
        description: 'Your browser passkey is now registered in SmartAccount on Soroban.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Passkey creation failed';
      const friendly = /NotAllowed|abort|timed out/i.test(message)
        ? 'Passkey prompt was cancelled or timed out. Try again, or use the 1-Click Demo Passkey.'
        : message;
      setError(friendly);
      toast.error('Could not create passkey', { description: friendly });
    } finally {
      setBusy(false);
    }
  };

  const useDemo = async () => {
    await refresh();
    toast.success('Demo passkey ready', {
      description: 'The agent signing key is registered in SmartAccount. You can run all three scenarios now.',
    });
  };

  return (
    <Card id="passkey-wallet" className="flex h-full flex-col overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_10px_24px_-12px_rgba(79,70,229,0.9)]">
              <Fingerprint className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Passkey Wallet</CardTitle>
              <CardDescription>Seedless WebAuthn control of your treasury</CardDescription>
            </div>
          </div>
          <Badge variant={chain?.mode === 'onchain' ? 'success' : 'warning'}>{chain?.mode === 'onchain' ? 'On-chain' : 'Simulator'}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <div className="space-y-2">
          {passkeys.map((pk) => (
            <div key={pk.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface-2/70 px-3 py-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                {pk.kind === 'demo' ? <Sparkles className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-semibold">{pk.label}</p>
                  {pk.kind === 'demo' && (
                    <Badge variant="indigo" className="px-1.5 py-0 text-[9px]">
                      Agent signer
                    </Badge>
                  )}
                  {pk.kind === 'browser' && (
                    <Badge variant="success" className="px-1.5 py-0 text-[9px]">
                      This device
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                  {shortAddress(pk.publicKeyHex, 12, 8)} · added {formatTime(pk.addedAt)}
                </p>
              </div>
              {pk.onchain ? (
                <span title="Registered on-chain" className="text-emerald-500">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              ) : (
                <span title="Stored locally" className="text-amber-500">
                  <ShieldCheck className="h-4 w-4" />
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="gradient" onClick={createPasskey} disabled={busy} className="w-full">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {busy ? 'Waiting for passkey…' : 'Create Passkey Wallet'}
          </Button>
          <Button variant="outline" onClick={useDemo} disabled={busy} className="w-full">
            <Sparkles className="h-4 w-4 text-indigo-500" /> 1-Click Demo Passkey
          </Button>
        </div>

        {error && <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">{error}</p>}

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Real Touch ID / Face ID / Windows Hello credentials are registered on-chain via <span className="font-mono">SmartAccount.add_passkey</span>. The software demo passkey stays active so the autonomous agent can sign while you sleep.
        </p>

        <div className="mt-auto grid grid-cols-3 gap-2 border-t border-border pt-4 text-center">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">SmartAccount</p>
            <a
              href={explorerContract(DEPLOYMENTS.contracts.smartAccount)}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              {shortAddress(DEPLOYMENTS.contracts.smartAccount, 5, 4)} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Nonce</p>
            <p className="mt-0.5 font-mono text-[11px] font-semibold">{chain?.nonce ?? 0}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Passkeys</p>
            <p className="mt-0.5 font-mono text-[11px] font-semibold">{chain?.passkeyCount ?? passkeys.length} on-chain</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
