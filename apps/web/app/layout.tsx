import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy Genie — MCP-Native AI Food Ordering',
  description:
    'Safety-first conversational food ordering powered by MCP tools, dietary & allergen guardrails, and live order tracking.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
