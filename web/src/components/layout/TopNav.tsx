'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fingerprint, Store, Wallet } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { OracleFeedTicker } from '@/components/shared/OracleFeedTicker';
import { Badge } from '@/components/ui/badge';
import { DEPLOYMENTS, NETWORK_LABEL } from '@/lib/deployments';
import { shortAddress } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BrandMark } from './BrandMark';
import { LiveTxDrawer } from './LiveTxDrawer';
import { ThemeToggle } from './ThemeToggle';

const TABS = [
  { href: '/user', label: 'User & Agent Treasury', short: 'Treasury', icon: Wallet },
  { href: '/merchant', label: 'Merchant & Anchor Portal', short: 'Merchant', icon: Store },
];

export function TopNav() {
  const pathname = usePathname();
  const { status } = useOrbital();
  const ledger = status?.chain.latestLedger;
  const passkeyCount = status?.passkeys.length ?? 1;

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 glass">
      <div className="container flex h-16 items-center gap-3">
        <BrandMark />

        <nav className="mx-auto hidden items-center gap-1 rounded-2xl border border-border bg-muted/60 p-1 lg:flex">
          {TABS.map((tab) => {
            const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={cn(
                  'flex items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-semibold transition-all',
                  active
                    ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
                    : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
                )}
              >
                <tab.icon className={cn('h-4 w-4', active ? 'text-indigo-500' : '')} />
                {tab.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2 lg:ml-0">
          <OracleFeedTicker />
          <div className="hidden items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1.5 text-[11px] font-semibold shadow-sm md:flex">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70 animate-pulse-ring" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span>{NETWORK_LABEL.replace('Stellar ', '')}</span>
            {ledger && <span className="hidden font-mono text-[10px] font-medium text-muted-foreground xl:inline">#{ledger.toLocaleString()}</span>}
          </div>
          <LiveTxDrawer />
          <ThemeToggle />
          <Link
            href="/user"
            className="hidden items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1.5 text-xs font-semibold shadow-sm transition hover:border-indigo-500/40 sm:flex"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-white">
              <Fingerprint className="h-3.5 w-3.5" />
            </span>
            <span className="hidden md:inline">Demo Passkey</span>
            <span className="font-mono text-[10px] font-medium text-muted-foreground">{shortAddress(DEPLOYMENTS.contracts.smartAccount, 4, 4)}</span>
            <Badge variant="success" className="hidden px-1.5 py-0 text-[9px] lg:inline-flex">
              {passkeyCount} key{passkeyCount === 1 ? '' : 's'}
            </Badge>
          </Link>
        </div>
      </div>

      <div className="container pb-2.5 lg:hidden">
        <nav className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/60 p-1">
          {TABS.map((tab) => {
            const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition',
                  active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
                )}
              >
                <tab.icon className={cn('h-3.5 w-3.5', active ? 'text-indigo-500' : '')} />
                {tab.short}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
