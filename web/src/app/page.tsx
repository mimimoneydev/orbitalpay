import type { Metadata } from 'next';
import { LandingPage } from '@/components/landing/LandingPage';

export const metadata: Metadata = {
  title: 'OrbitalPay — On-chain spend limits for AI agents',
  description:
    'Passkey smart-account treasury with on-chain spend guardrails, multi-oracle FX protection, x402 agent checkout and instant East African mobile money payouts on Stellar.',
};

export default function Page() {
  return <LandingPage />;
}
