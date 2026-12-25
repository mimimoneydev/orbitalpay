import type { Metadata } from 'next';
import { Badge } from '@/components/ui/badge';
import { GuardrailStatusPill } from '@/components/shared/GuardrailStatusPill';
import { ActivityTable } from '@/components/shared/ActivityTable';
import { AgentConsole } from '@/components/user/AgentConsole';
import { GuardrailsPanel } from '@/components/user/GuardrailsPanel';
import { HeroTreasuryCard } from '@/components/user/HeroTreasuryCard';
import { OraclePanel } from '@/components/user/OraclePanel';
import { PasskeyCard } from '@/components/user/PasskeyCard';

export const metadata: Metadata = {
  title: 'Treasury — OrbitalPay',
  description: 'Passkey smart-account treasury with programmable guardrails and an autonomous cross-border payment agent.',
};

export default function UserPage() {
  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.12),transparent_65%)]" />
      <div className="container py-8 sm:py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <Badge variant="indigo" className="mb-3">
              User &amp; Agent Treasury
            </Badge>
            <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
              Your passkey treasury, with guardrails that <span className="gradient-text">never sleep.</span>
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
              Hold stablecoins, configure on-chain spend policy, and let an autonomous agent settle x402 invoices and mobile money payouts — while PriceGuard and PolicySigner protect every cent.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <GuardrailStatusPill />
            <p className="text-[11px] text-muted-foreground">Soroban smart account · Stellar Testnet</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <HeroTreasuryCard />
          </div>
          <div className="lg:col-span-5">
            <PasskeyCard />
          </div>
          <div className="lg:col-span-7">
            <GuardrailsPanel />
          </div>
          <div className="lg:col-span-5">
            <OraclePanel />
          </div>
          <div className="lg:col-span-12">
            <AgentConsole />
          </div>
          <div className="lg:col-span-12">
            <ActivityTable limit={8} />
          </div>
        </div>
      </div>
    </div>
  );
}
