import { NextResponse } from 'next/server';
import { sepAnchorInfo } from '@/lib/anchor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(sepAnchorInfo(), { headers: { 'Cache-Control': 'no-store' } });
}
