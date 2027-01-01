import type { Metadata } from 'next'
import { Mona_Sans } from 'next/font/google'
import './globals.css'

const mona = Mona_Sans({ subsets: ['latin'], axes: ['wdth'], variable: '--font-mona' })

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
    <html lang="en" className={mona.variable} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
