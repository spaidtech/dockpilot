import type { Metadata } from 'next';
import { ThemeProvider } from '@/components/theme-provider';
import './globals.css';

export const metadata: Metadata = {
  title: 'DockPilot — Application Infrastructure Platform',
  description: 'Users manage applications. DockPilot manages infrastructure.',
};

const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('dockpilot-theme');var t=(s==='light'||s==='dark')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;}catch(e){document.documentElement.dataset.theme='dark';document.documentElement.style.colorScheme='dark';}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased bg-[var(--dp-bg)] text-[var(--dp-text)]">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
