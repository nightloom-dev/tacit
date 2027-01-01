import type { Metadata } from 'next'
import { Sofia_Sans } from 'next/font/google'
import './globals.css'

const sofia = Sofia_Sans({ subsets: ['latin', 'cyrillic'], weight: ['400', '600'], variable: '--font-sofia' })

export const metadata: Metadata = {
  title: 'LeastSaid: three agents share one GPU and say as little as possible',
  description:
    'A negotiation between three AI agents that finds the fairest GPU schedule without a coordinator and without giving reasons.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sofia.variable}>
      <body>{children}</body>
    </html>
  )
}
