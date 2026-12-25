'use client';

import Link from 'next/link';
import { Orbit } from 'lucide-react';
import { cn } from '@/lib/utils';

export function BrandMark({ compact = false, light = false }: { compact?: boolean; light?: boolean }) {
  return (
    <Link href="/" className="group flex items-center gap-2.5">
      <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-indigo-500 text-white shadow-[0_8px_20px_-8px_rgba(79,70,229,0.8)] transition-transform group-hover:scale-105">
        <Orbit className="h-5 w-5" strokeWidth={2.2} />
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-emerald-400" />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className={cn('text-[17px] font-bold tracking-tight', light ? 'text-white' : 'text-foreground')}>
            Orbital<span className="text-indigo-500">Pay</span>
          </span>
          <span className={cn('mt-1 text-[9px] font-semibold uppercase tracking-[0.22em]', light ? 'text-white/55' : 'text-muted-foreground')}>
            Stellar treasury
          </span>
        </span>
      )}
    </Link>
  );
}
