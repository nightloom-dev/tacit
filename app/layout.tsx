import type { Metadata } from 'next'
import { Sofia_Sans } from 'next/font/google'
import './globals.css'

const sofia = Sofia_Sans({ subsets: ['latin', 'cyrillic'], weight: ['400', '600'], variable: '--font-sofia' })

const title = 'Tacit: three labs share one GPU without showing their private notes'
const description =
  'A negotiation between three AI agents that finds the fairest GPU schedule without a coordinator and without giving reasons.'

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, siteName: 'Tacit', type: 'website', locale: 'en_GB' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // A saved theme adds `data-theme` in the browser, which the server cannot know about.
    <html lang="en" className={sofia.variable} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
