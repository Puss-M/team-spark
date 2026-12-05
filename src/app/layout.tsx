import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Team Spark — 团队灵感共鸣',
    template: '%s · Team Spark',
  },
  description:
    '记录每一个念头，用语义检索让它在团队里找到共鸣。支持公开与私密灵感，基于 pgvector 的相似度匹配。',
  applicationName: 'Team Spark',
  openGraph: {
    title: 'Team Spark — 团队灵感共鸣',
    description: '记录每一个念头，用语义检索让它在团队里找到共鸣。',
    type: 'website',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Match the light/dark surface tokens so the browser chrome doesn't flash.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fcfcfd' },
    { media: '(prefers-color-scheme: dark)', color: '#232528' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
