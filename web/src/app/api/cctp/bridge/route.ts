import { NextResponse } from 'next/server';
import { bridgeUsdc } from '@/lib/cctp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  let body: { amount?: number; sourceChain?: 'base-sepolia' | 'ethereum-sepolia' | 'arbitrum-sepolia' };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const result = await bridgeUsdc({
      amount: Number(body.amount),
      sourceChain: body.sourceChain,
    });
    return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Bridge failed' }, { status: 400 });
  }
}
