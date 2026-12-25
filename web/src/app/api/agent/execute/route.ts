import { NextResponse } from 'next/server';
import { runAgent } from '@/lib/agent-engine';
import { readState } from '@/lib/store';
import type { AgentRunInput, CorridorId, ScenarioId } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SCENARIOS: ScenarioId[] = ['happy', 'policy_block', 'stale_oracle', 'custom'];
const CORRIDORS: CorridorId[] = ['UGX_MTN', 'UGX_AIRTEL', 'KES_MPESA', 'TZS_TIGO'];

export async function POST(request: Request) {
  let body: AgentRunInput;
  try {
    body = (await request.json()) as AgentRunInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const scenario = SCENARIOS.includes(body.scenario) ? body.scenario : 'custom';
  if (body.corridor && !CORRIDORS.includes(body.corridor)) {
    return NextResponse.json({ error: 'Unsupported corridor' }, { status: 400 });
  }
  if (body.amount !== undefined) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000) {
      return NextResponse.json({ error: 'Amount must be between 0.01 and 100,000' }, { status: 400 });
    }
  }
  if (body.phone && !/^\+?[\d\s()-]{9,18}$/.test(body.phone)) {
    return NextResponse.json({ error: 'Invalid mobile money phone number' }, { status: 400 });
  }

  try {
    const run = await runAgent({ ...body, scenario });
    return NextResponse.json(run, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[api/agent] fatal:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Agent execution failed' },
      { status: 500 },
    );
  }
}

export async function GET() {
  const state = readState();
  return NextResponse.json({ runs: state.agentRuns.slice(0, 10) }, { headers: { 'Cache-Control': 'no-store' } });
}
