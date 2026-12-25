import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';
import { Providers } from '@/components/providers/providers';
import { TopNav } from '@/components/layout/TopNav';

export const metadata: Metadata = {
  title: 'OrbitalPay — Passkey Smart-Account Treasury & Autonomous Remittance Agent',
  description:
    'Seedless passkey treasury on Stellar with on-chain spend guardrails, multi-oracle FX protection, x402 checkout and instant East African mobile money payouts.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground">
        <Providers>
          <TopNav />
          <main>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
