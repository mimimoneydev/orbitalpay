import { NextResponse } from 'next/server';
import { getStatus } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = await getStatus();
    return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[api/status] failed:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to load status' }, { status: 500 });
  }
}
