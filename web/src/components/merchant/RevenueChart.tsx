'use client';

import * as React from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatUsd } from '@/lib/format';
import { cn } from '@/lib/utils';

const BASE_7D = [286, 412, 368, 524, 478, 612, 0];
const BASE_30D = [1420, 1680, 1510, 1890, 1760, 2040, 1920, 2210, 2080, 2390, 2260, 2510, 0];

export function RevenueChart() {
  const { status } = useOrbital();
  const [range, setRange] = React.useState<'7d' | '30d'>('7d');
  const volume = status?.stats.volume24hUsd ?? 0;

  const data = React.useMemo(() => {
    const now = new Date();
    if (range === '7d') {
      return BASE_7D.map((base, idx) => {
        const d = new Date(now);
        d.setDate(now.getDate() - (6 - idx));
        return {
          label: d.toLocaleDateString('en-US', { weekday: 'short' }),
          volume: idx === 6 ? Number(volume.toFixed(2)) : base,
          payouts: idx === 6 ? Math.max(3, Math.round(volume / 28)) : Math.round(base / 32),
        };
      });
    }
    return BASE_30D.map((base, idx) => {
      const d = new Date(now);
      d.setDate(now.getDate() - (BASE_30D.length - 1 - idx) * 2);
      return {
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        volume: idx === BASE_30D.length - 1 ? Number(volume.toFixed(2)) : base,
        payouts: idx === BASE_30D.length - 1 ? Math.max(3, Math.round(volume / 28)) : Math.round(base / 32),
      };
    });
  }, [range, volume]);

  const total = data.reduce((sum, d) => sum + d.volume, 0);

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <BarChart3 className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Settlement volume</CardTitle>
              <CardDescription>
                {formatUsd(total)} processed across {range === '7d' ? '7' : '30'} days
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="success" className="gap-1">
              <TrendingUp className="h-3 w-3" /> +18.6%
            </Badge>
            <div className="flex rounded-xl bg-muted p-1">
              {(['7d', '30d'] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                    range === r ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {r === '7d' ? '7D' : '30D'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-2">
        <div className="h-[250px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 12, right: 8, left: -16, bottom: 0 }}>
              <defs>
                <linearGradient id="orbitalVolume" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366F1" stopOpacity={0.35} />
                  <stop offset="55%" stopColor="#8B5CF6" stopOpacity={0.12} />
                  <stop offset="100%" stopColor="#10B981" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} dy={8} />
              <YAxis
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                tickFormatter={(v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)}
                width={58}
              />
              <Tooltip
                cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
                formatter={((value: unknown, name: unknown) => [name === 'volume' ? formatUsd(Number(value ?? 0)) : String(value ?? ''), name === 'volume' ? 'Volume' : 'Payouts']) as never}
                labelStyle={{ color: 'var(--foreground)', fontWeight: 600, fontSize: 12 }}
                itemStyle={{ fontSize: 12 }}
              />
              <Area type="monotone" dataKey="volume" stroke="#6366F1" strokeWidth={2.5} fill="url(#orbitalVolume)" activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-indigo-500" /> USDC + EURC x402 settlements
          </span>
          <span>Last point reflects live testnet + seeded demo volume</span>
        </div>
      </CardContent>
    </Card>
  );
}
