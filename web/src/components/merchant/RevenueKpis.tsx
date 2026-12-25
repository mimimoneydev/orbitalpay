'use client';

import { ArrowDownRight, ArrowUpRight, DollarSign, Radio, ReceiptText, Timer } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Card } from '@/components/ui/card';
import { formatUsd } from '@/lib/format';
import { cn } from '@/lib/utils';

export function RevenueKpis() {
  const { status } = useOrbital();
  const stats = status?.stats;
  const paid = status?.invoices.filter((i) => i.status === 'paid').length ?? 0;
  const volume = stats?.volume24hUsd ?? 0;
  const apiCalls = stats?.apiCalls ?? 0;
  const avgSeconds = Math.max(1.2, (stats?.avgSettlementMs ?? 4200) / 1000);

  const cards = [
    {
      label: 'Gross volume',
      sub: 'Last 24 hours',
      value: formatUsd(volume),
      icon: DollarSign,
      trend: '+18.6%',
      up: true,
      accent: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
    },
    {
      label: 'Paid invoices',
      sub: `${paid} settled via x402`,
      value: String(paid),
      icon: ReceiptText,
      trend: '+3 today',
      up: true,
      accent: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'x402 API calls',
      sub: '402 challenges + 200 releases',
      value: apiCalls.toLocaleString(),
      icon: Radio,
      trend: '99.98% uptime',
      up: true,
      accent: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    },
    {
      label: 'Avg settlement time',
      sub: 'Invoice → mobile money receipt',
      value: `${avgSeconds.toFixed(1)}s`,
      icon: Timer,
      trend: '-0.8s faster',
      up: true,
      accent: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <Card key={card.label} className="card-hover p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">{card.label}</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight tabular">{card.value}</p>
            </div>
            <span className={cn('flex h-10 w-10 items-center justify-center rounded-xl', card.accent)}>
              <card.icon className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">{card.sub}</span>
            <span
              className={cn(
                'inline-flex items-center gap-0.5 text-[11px] font-semibold',
                card.up ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400',
              )}
            >
              {card.up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
              {card.trend}
            </span>
          </div>
        </Card>
      ))}
    </div>
  );
}
