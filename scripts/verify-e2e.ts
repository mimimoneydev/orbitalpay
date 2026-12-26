/**
 * OrbitalPay — automated end-to-end smoke test.
 *
 * Requires the web app to be running (npm run dev or npm run start) and
 * Soroban Testnet RPC to be reachable. Run with: npm run verify:e2e
 *
 * Asserts:
 *  1. x402 v2 endpoint returns HTTP 402 + PAYMENT-REQUIRED header with exact-scheme requirements.
 *  2. Happy path (guarded lane): real on-chain SmartAccount settlement, escrow receipt,
 *     MoMo payout, resource release via the on-chain settlement receipt.
 *  3. Real x402 exact-scheme payment from the official @x402/fetch client, settled on
 *     Stellar Testnet by the self-hosted facilitator (PAYMENT-SIGNATURE → 200).
 *  3b. x402 paid directly from the passkey SmartAccount (custom account __check_auth),
 *      plus an over-cap x402 transfer rejected by on-chain policy during simulation.
 *  4. Policy guardrail: $120 checkout blocked on-chain with ExceedsTxCap (1005), no funds moved.
 *  5. Stale oracle: EURC/UGX settlement blocked on-chain with ErrStaleOracle (2003), no funds moved.
 *  6. Oracle restore works and on-chain nonce / escrow count / USDC balance reconcile.
 */
import fs from 'node:fs';
import path from 'node:path';
import { API_BASE, ROOT, api, loadWebEnv, log, serverReachable, shortHash } from './lib/runtime';
import type { AgentRun, OrbitalStatus } from '../web/src/lib/types';

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];
function record(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
  log(ok ? '✓' : '✗', `${name} — ${detail}`);
}

function assert(name: string, condition: boolean, detail: string): void {
  record(name, condition, detail);
  if (!condition) throw new Error(`Assertion failed: ${name} (${detail})`);
}

async function rawGet(url: string, headers: Record<string, string> = {}) {
  return fetch(url, { headers, cache: 'no-store' });
}

async function main() {
  loadWebEnv();
  console.log(`\n🛰  OrbitalPay E2E verification → ${API_BASE}\n`);
  if (!(await serverReachable())) {
    throw new Error(`Web server is not reachable at ${API_BASE}. Start it with "npm run dev" (or "npm run start") and retry.`);
  }

  const info = await api<{ corridors: { id: string }[] }>('/api/anchor/info');
  assert('Anchor capability document', info.corridors.length === 4, `${info.corridors.map((c) => c.id).join(', ')}`);

  const before = await api<OrbitalStatus>('/api/stellar/status');
  assert('Soroban Testnet RPC reachable', before.chain.mode === 'onchain' && before.chain.healthy, `ledger #${before.chain.latestLedger} · nonce ${before.chain.nonce}`);
  const nonceBefore = before.chain.nonce ?? 0;
  const escrowBefore = before.chain.escrowTotal ?? 0;
  const usdcBefore = before.balances.USDC;

  // -------------------------------------------------------------------------
  // 1) x402 challenge endpoint
  // -------------------------------------------------------------------------
  const challengeRes = await rawGet(`${API_BASE}/api/x402/invoice?amount=9.99&currency=USDC&memo=${encodeURIComponent('E2E challenge probe')}`);
  const challengeJson = (await challengeRes.json()) as {
    x402Version?: number;
    accepts?: { scheme?: string; network?: string; amount?: string; asset?: string; payTo?: string }[];
    invoice?: { id?: string };
  };
  const accept = challengeJson.accepts?.[0];
  const expectedAsset = before.chain.mode === 'onchain' ? undefined : undefined;
  assert(
    'x402 v2 challenge returns 402',
    challengeRes.status === 402 &&
      challengeJson.x402Version === 2 &&
      accept?.scheme === 'exact' &&
      accept?.network === 'stellar:testnet' &&
      accept?.amount === '99900000' &&
      Boolean(accept?.asset?.startsWith('C')) &&
      Boolean(accept?.payTo?.startsWith('G')),
    `HTTP ${challengeRes.status} · ${accept?.scheme}/${accept?.network} · ${accept?.amount} stroops · asset ${accept?.asset?.slice(0, 8)}…`,
  );
  const requiredHeader = challengeRes.headers.get('payment-required');
  let decodedRequired: { x402Version?: number; accepts?: { amount?: string }[] } | null = null;
  try {
    decodedRequired = requiredHeader ? JSON.parse(Buffer.from(requiredHeader, 'base64').toString('utf8')) : null;
  } catch {
    decodedRequired = null;
  }
  assert(
    'PAYMENT-REQUIRED header carries the x402 v2 offer',
    decodedRequired?.x402Version === 2 && decodedRequired?.accepts?.[0]?.amount === '99900000',
    `x402Version=${decodedRequired?.x402Version ?? 'missing'} · amount=${decodedRequired?.accepts?.[0]?.amount ?? 'missing'}`,
  );
  assert('x402 WWW-Authenticate header', (challengeRes.headers.get('www-authenticate') || '').startsWith('x402'), challengeRes.headers.get('www-authenticate') || 'missing');

  // -------------------------------------------------------------------------
  // 2) Happy path (real on-chain)
  // -------------------------------------------------------------------------
  log('→', 'Running happy path (x402 → PriceGuard → PolicySigner → Soroban → MTN MoMo)…');
  const happy = await api<AgentRun>('/api/agent/execute', { method: 'POST', body: JSON.stringify({ scenario: 'happy' }) });
  assert(
    'Happy path settled on-chain',
    happy.status === 'completed' && happy.chainMode === 'onchain' && Boolean(happy.txHash) && happy.steps.every((s) => s.status === 'done'),
    `status=${happy.status} mode=${happy.chainMode} tx=${shortHash(happy.txHash)}`,
  );
  assert('Happy path escrow receipt recorded', Boolean(happy.escrowTxHash), `escrow tx=${shortHash(happy.escrowTxHash)}`);
  const expectedUgx = Math.round(18.5 * (happy.invoice?.verifiedRate ?? 0));
  assert(
    'Happy path MoMo payout completed',
    Boolean(
      happy.payout &&
        happy.payout.status === 'completed' &&
        happy.payout.currency === 'UGX' &&
        happy.payout.localAmount === expectedUgx &&
        expectedUgx > 0,
    ),
    happy.payout
      ? `${happy.payout.provider} ${happy.payout.localAmount} ${happy.payout.currency} @ ${happy.invoice?.verifiedRate} · ${happy.payout.providerRef}`
      : 'no payout',
  );
  assert('Happy path invoice paid + proof', happy.invoice?.status === 'paid' && Boolean(happy.invoice.paymentProof), `invoice 0x${happy.invoice?.id.slice(0, 8)}…`);

  // x402 200 OK with proof; 402 without proof
  const paidInvoiceId = happy.invoice!.id;
  const noProofRes = await rawGet(`${API_BASE}/api/x402/invoice?id=${paidInvoiceId}`);
  assert('Settled invoice still challenges without proof', noProofRes.status === 402, `HTTP ${noProofRes.status}`);
  const proofRes = await rawGet(`${API_BASE}/api/x402/invoice?id=${paidInvoiceId}`, { 'X-ORBITAL-SETTLEMENT': happy.invoice!.paymentProof! });
  const proofJson = (await proofRes.json()) as { paid?: boolean; resource?: { delivered?: boolean; invoiceId?: string } };
  assert(
    'Guarded settlement receipt releases resource',
    proofRes.status === 200 && proofJson.paid === true && proofJson.resource?.delivered === true && proofJson.resource?.invoiceId === paidInvoiceId,
    `HTTP ${proofRes.status} · delivered=${proofJson.resource?.delivered}`,
  );
  const wrongProofRes = await rawGet(`${API_BASE}/api/x402/invoice?id=${paidInvoiceId}`, {
    'X-ORBITAL-SETTLEMENT': Buffer.from(JSON.stringify({ v: 1, invoiceId: paidInvoiceId, txHash: 'deadbeef' })).toString('base64'),
  });
  assert('Settlement receipt with wrong tx hash is rejected', wrongProofRes.status === 402, `HTTP ${wrongProofRes.status}`);

  // -------------------------------------------------------------------------
  // 2b) Real x402 exact-scheme payment with the official @x402/fetch client
  // -------------------------------------------------------------------------
  log('→', 'Paying a fresh invoice with the official x402 client (exact scheme, facilitator-settled)…');
  const payerSecret = process.env.X402_PAYER_SECRET;
  assert('x402 payer key configured', Boolean(payerSecret), payerSecret ? 'X402_PAYER_SECRET present' : 'X402_PAYER_SECRET missing in web/.env.local');
  const x402Created = await api<{
    invoice: { id: string; amount: number; currency: string; status: string };
    challengeUrl: string;
    paymentRequirements: { asset: string; amount: string; payTo: string };
  }>('/api/x402/invoice', {
    method: 'POST',
    body: JSON.stringify({ merchantId: 'kampala-cloud', amount: 0.5, currency: 'USDC', description: 'E2E x402 exact-scheme payment' }),
  });
  const { wrapFetchWithPaymentFromConfig } = await import('@x402/fetch');
  const { createEd25519Signer } = await import('@x402/stellar');
  const { ExactStellarScheme } = await import('@x402/stellar/exact/client');
  const x402Signer = createEd25519Signer(payerSecret!, 'stellar:testnet');
  const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [{ network: 'stellar:*', client: new ExactStellarScheme(x402Signer) }],
    spendControls: {
      maxAmountPerPayment: false,
      allowedAssets: [{ network: 'stellar:testnet', asset: x402Created.paymentRequirements.asset, maxAmountPerPayment: '10000000' }],
    },
  });
  const x402Res = await fetchWithPayment(x402Created.challengeUrl, { method: 'GET' });
  const x402Body = (await x402Res.json()) as {
    paid?: boolean;
    resource?: { delivered?: boolean; invoiceId?: string };
    proof?: { transaction?: string; payer?: string };
    invoice?: { status?: string; txHash?: string };
  };
  assert(
    'Official x402 client paid the invoice (200 OK)',
    x402Res.status === 200 &&
      x402Body.paid === true &&
      x402Body.resource?.delivered === true &&
      x402Body.resource?.invoiceId === x402Created.invoice.id &&
      Boolean(x402Body.proof?.transaction) &&
      x402Body.invoice?.status === 'paid',
    `HTTP ${x402Res.status} · tx=${shortHash(x402Body.proof?.transaction)} · payer=${x402Body.proof?.payer?.slice(0, 8)}…`,
  );
  assert(
    'x402 settlement tx recorded on invoice',
    x402Body.invoice?.txHash === x402Body.proof?.transaction,
    `invoice tx=${shortHash(x402Body.invoice?.txHash)}`,
  );
  const x402NoHeader = await rawGet(x402Created.challengeUrl);
  assert('Settled x402 invoice still requires proof', x402NoHeader.status === 402, `HTTP ${x402NoHeader.status}`);
  const x402Malformed = await rawGet(x402Created.challengeUrl, { 'PAYMENT-SIGNATURE': 'not-a-valid-payment-payload' });
  assert('Malformed PAYMENT-SIGNATURE is rejected', x402Malformed.status === 402 || x402Malformed.status === 400, `HTTP ${x402Malformed.status}`);

  // -------------------------------------------------------------------------
  // 2c) x402 paid directly from the passkey SmartAccount (custom account)
  // -------------------------------------------------------------------------
  log('→', 'Paying an invoice directly from the passkey SmartAccount (x402 + __check_auth)…');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployments', 'testnet.json'), 'utf8')) as {
    contracts: { smartAccount: string };
    passkey: { demo: { publicKeyHex: string; d: string; x: string; y: string } };
  };
  const { createPasskeyAccountSigner } = await import('../web/src/lib/x402-account-signer');
  const accountSigner = createPasskeyAccountSigner({
    smartAccount: manifest.contracts.smartAccount,
    passkeyPublicKeyHex: manifest.passkey.demo.publicKeyHex,
    passkeyKey: { d: manifest.passkey.demo.d, x: manifest.passkey.demo.x, y: manifest.passkey.demo.y },
    origin: process.env.DEMO_PASSKEY_ORIGIN || 'http://localhost:3000',
  });
  const accountInvoice = await api<{
    invoice: { id: string };
    challengeUrl: string;
    paymentRequirements: { asset: string };
  }>('/api/x402/invoice', {
    method: 'POST',
    body: JSON.stringify({ merchantId: 'kampala-cloud', amount: 0.25, currency: 'USDC', description: 'E2E x402 from passkey SmartAccount' }),
  });
  const payFromAccount = wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [{ network: 'stellar:*', client: new ExactStellarScheme(accountSigner) }],
    spendControls: {
      maxAmountPerPayment: false,
      allowedAssets: [{ network: 'stellar:testnet', asset: accountInvoice.paymentRequirements.asset, maxAmountPerPayment: '100000000' }],
    },
  });
  let accountRes: Response;
  try {
    accountRes = await payFromAccount(accountInvoice.challengeUrl, { method: 'GET' });
  } catch (error) {
    const cause = (error as { cause?: Error }).cause;
    throw new Error(
      `x402 SmartAccount payment could not be created: ${error instanceof Error ? error.message : String(error)}` +
        (cause?.message ? ` (${cause.message.slice(0, 200)})` : ''),
    );
  }
  const accountBody = (await accountRes.json()) as {
    paid?: boolean;
    error?: string;
    proof?: { transaction?: string; payer?: string };
    invoice?: { status?: string; txHash?: string };
  };
  assert(
    'x402 paid from passkey SmartAccount via __check_auth',
    accountRes.status === 200 &&
      accountBody.paid === true &&
      accountBody.proof?.payer === manifest.contracts.smartAccount &&
      Boolean(accountBody.proof?.transaction) &&
      accountBody.invoice?.status === 'paid',
    accountBody.paid
      ? `HTTP ${accountRes.status} · tx=${shortHash(accountBody.proof?.transaction)} · payer=${accountBody.proof?.payer?.slice(0, 10)}…`
      : `HTTP ${accountRes.status} · ${accountBody.error?.slice(0, 120) ?? 'no error message'}`,
  );

  // An x402 transfer above the $50 per-tx cap must be rejected on-chain during
  // payment creation (the client re-simulates and __check_auth fails policy).
  const overCapInvoice = await api<{
    invoice: { id: string };
    challengeUrl: string;
  }>('/api/x402/invoice', {
    method: 'POST',
    body: JSON.stringify({ merchantId: 'kampala-cloud', amount: 120, currency: 'USDC', description: 'E2E over-cap x402 from SmartAccount' }),
  });
  // The client-side spend control must allow 120 USDC here so the payment is
  // actually built and simulated — otherwise the block would be client-side
  // only. The rejection must come from SmartAccount.__check_auth → PolicySigner.
  const payOverCap = wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [{ network: 'stellar:*', client: new ExactStellarScheme(accountSigner) }],
    spendControls: {
      maxAmountPerPayment: false,
      allowedAssets: [{ network: 'stellar:testnet', asset: accountInvoice.paymentRequirements.asset, maxAmountPerPayment: '2000000000' }],
    },
  });
  let overCapBlocked = false;
  let overCapDetail = '';
  try {
    const overRes = await payOverCap(overCapInvoice.challengeUrl, { method: 'GET' });
    overCapDetail = `HTTP ${overRes.status}`;
    overCapBlocked = overRes.status === 402;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cause = (error as { cause?: Error }).cause?.message ?? '';
    const combined = `${message} ${cause}`;
    overCapDetail = combined.slice(0, 200);
    // On-chain rejection surfaces from simulation as PolicyRejected (contract
    // error #15) or a failed simulation; a client-side spendControls rejection
    // does not count as an on-chain block.
    overCapBlocked = /simulat|PolicyRejected|Error\(Contract, #15\)|HostError|contract/i.test(combined) && !/spendControls/i.test(combined);
  }
  assert('x402 transfer above the $50 cap is blocked on-chain by PolicySigner (__check_auth)', overCapBlocked, overCapDetail);
  const overCapView = await api<{ invoice: { status: string } }>(`/api/invoice/${overCapInvoice.invoice.id}`);
  assert('Blocked x402 invoice stays open (no funds moved)', overCapView.invoice.status === 'open', `status=${overCapView.invoice.status}`);

  // -------------------------------------------------------------------------
  // 3) Policy guardrail block (real on-chain PaymentBlocked)
  // -------------------------------------------------------------------------
  log('→', 'Running policy block ($120.00 vs $50.00 cap)…');
  const policyRun = await api<AgentRun>('/api/agent/execute', { method: 'POST', body: JSON.stringify({ scenario: 'policy_block' }) });
  assert(
    'Policy block returns ExceedsTxCap (1005) on-chain',
    policyRun.status === 'blocked' && policyRun.chainMode === 'onchain' && policyRun.errorCode === 1005 && Boolean(policyRun.txHash),
    `status=${policyRun.status} code=${policyRun.errorCode} tx=${shortHash(policyRun.txHash)}`,
  );
  assert('Policy block did not pay out', !policyRun.payout && policyRun.invoice?.status === 'open' && policyRun.steps.find((s) => s.key === 'receipt')?.status === 'skipped', 'invoice open · receipt step skipped');

  // -------------------------------------------------------------------------
  // 4) Stale oracle block (real on-chain PaymentBlocked)
  // -------------------------------------------------------------------------
  log('→', 'Running stale oracle scenario (aged EURC/UGX feeds)…');
  const staleRun = await api<AgentRun>('/api/agent/execute', { method: 'POST', body: JSON.stringify({ scenario: 'stale_oracle' }) });
  assert(
    'Stale oracle returns ErrStaleOracle (2003) on-chain',
    staleRun.status === 'blocked' && staleRun.chainMode === 'onchain' && staleRun.errorCode === 2003 && Boolean(staleRun.txHash),
    `status=${staleRun.status} code=${staleRun.errorCode} tx=${shortHash(staleRun.txHash)}`,
  );
  assert('Stale oracle did not pay out', !staleRun.payout && staleRun.steps.find((s) => s.key === 'oracle')?.status === 'blocked', 'oracle + settlement steps blocked');

  // -------------------------------------------------------------------------
  // 5) Restore oracle + reconcile chain state
  // -------------------------------------------------------------------------
  log('→', 'Restoring EURC/UGX oracle feeds…');
  const restored = await api<OrbitalStatus & { warning?: string }>('/api/oracle', { method: 'POST', body: JSON.stringify({ stale: false }) });
  assert('Oracle feeds restored', restored.oracle.staleMode === false && restored.oracle.feeds.EURC_UGX.fresh === true && !restored.warning, `EURC/UGX fresh · median ${restored.oracle.feeds.EURC_UGX.median}`);

  const after = await api<OrbitalStatus>('/api/stellar/status');
  const nonceAfter = after.chain.nonce ?? 0;
  const escrowAfter = after.chain.escrowTotal ?? 0;
  assert('Nonce incremented by exactly 1 (guarded happy path)', nonceAfter === nonceBefore + 1, `${nonceBefore} → ${nonceAfter}`);
  assert('Escrow receipts incremented by 3 (guarded + 2 x402 lanes)', escrowAfter === escrowBefore + 3, `${escrowBefore} → ${escrowAfter}`);
  assert('SmartAccount USDC debited by 18.75 (18.50 guarded + 0.25 x402)', Math.abs(usdcBefore - after.balances.USDC - 18.75) < 0.001, `${usdcBefore.toFixed(2)} → ${after.balances.USDC.toFixed(2)} USDC`);

  const report = {
    generatedAt: new Date().toISOString(),
    apiBase: API_BASE,
    network: 'testnet',
    passed: checks.filter((c) => c.ok).length,
    failed: checks.filter((c) => !c.ok).length,
    checks,
    transactions: {
      happyPayment: happy.txHash,
      happyEscrowReceipt: happy.escrowTxHash,
      x402Payment: x402Body.proof?.transaction,
      x402SmartAccountPayment: accountBody.proof?.transaction,
      policyBlocked: policyRun.txHash,
      staleOracleBlocked: staleRun.txHash,
    },
    before: { nonce: nonceBefore, escrowTotal: escrowBefore, usdc: usdcBefore },
    after: { nonce: nonceAfter, escrowTotal: escrowAfter, usdc: after.balances.USDC },
  };
  fs.mkdirSync(path.join(ROOT, 'deployments'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'deployments', 'verify-report.json'), JSON.stringify(report, null, 2));

  console.log('\n── E2E summary ──────────────────────────────────────────────');
  console.log(`Checks passed    ${report.passed}/${checks.length}`);
  console.log(`Happy payment    ${happy.txHash}`);
  console.log(`Escrow receipt   ${happy.escrowTxHash}`);
  console.log(`x402 settlement  ${x402Body.proof?.transaction}`);
  console.log(`x402 SmartAcct   ${accountBody.proof?.transaction}`);
  console.log(`Policy blocked   ${policyRun.txHash}`);
  console.log(`Stale blocked    ${staleRun.txHash}`);
  console.log(`Chain state      nonce ${nonceBefore}→${nonceAfter} · escrow ${escrowBefore}→${escrowAfter} · USDC ${usdcBefore.toFixed(2)}→${after.balances.USDC.toFixed(2)}`);
  console.log(`Report           deployments/verify-report.json`);
  console.log('─────────────────────────────────────────────────────────────\n');
  console.log('✅ OrbitalPay E2E verification passed\n');
}

main().catch((error) => {
  console.error('\n❌ E2E verification failed:', error instanceof Error ? error.message : error);
  console.error(`   Passed ${checks.filter((c) => c.ok).length}/${checks.length} checks before failure.`);
  process.exit(1);
});
