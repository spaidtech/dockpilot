import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'DockPilot — Self-Hosted Application Hosting',
  description: 'Users manage applications. DockPilot manages infrastructure.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
