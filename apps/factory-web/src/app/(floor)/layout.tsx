import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { cookies } from 'next/headers'
import { color } from '@nexus/ui/tokens/colors'
import { FloorApp } from '../../floor/FloorApp'
import { PressLook } from '../../floor/frame/PressLook'
import { earlyLine } from '../../lib/api/early'
import { isFloorLocale, LOCALE_COOKIE } from '../../lib/i18n/locales'
import { floorAppVersion } from '../../floor/install'
import '../fonts/urdu.css'

/**
 * The Floor view (A2 §1.6; SCR-020 … 025): an enrolled tablet's app under `/floor`, installable (its own web app
 * manifest, `start_url` /floor), on the floor density, with no office chrome. Its text (`floor`, and each floor task's: `floor-tasks`, `floor-scans` …) speaks the
 * device's language until someone signs in, then the person's (PLT-062): FloorApp brings the words of the one spoken and keeps them. Never imports the office view (check-view-boundaries).
 */
export const metadata: Metadata = {
  title: 'Nexus Factory · Floor',
  manifest: '/floor/manifest.webmanifest',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Nexus Floor', statusBarStyle: 'default' },
  icons: { icon: '/floor/icon.svg', apple: '/floor/icon.svg' },
}

export const viewport: Viewport = {
  themeColor: color.primary,
  width: 'device-width',
  initialScale: 1,
  // Gloved hands: + and - buttons zoom where it matters (design "Gloved hands"); the page itself stays put.
  viewportFit: 'cover',
}

/**
 * owb-fl7 (pick J): the Urdu font, loaded by the floor alone and drawn only where the floor speaks Urdu (`:lang(ur)`, floor/floor.css).
 * Noto Naskh Arabic, not Noto Nastaliq Urdu: Nastaliq's tall, sloped line needs about twice the line height, which the floor's fixed
 * 48 / 56 / 64 px controls (and a two-line label: the Urdu word above its small English word) cannot give. Not measured in a browser
 * (Owner rule: checks at the end): the end run measures it at 360 / 390 / 430 px. Not preloaded: a site without Urdu never fetches it.
 */
const URDU_FONT = "'Noto Naskh Arabic', serif"

/** As fetchFloorState asks (floor/api.ts): the person only when somebody is signed in. */
const FIRST_QUESTIONS = earlyLine('/api/floor/device', { when: 'operatorSignedIn', url: '/api/floor/me' })

export default async function FloorLayout({ children }: { children: ReactNode }) {
  // The version this page is served with (B-W2a-42 safe app updates): the tablet runs it until it may take a newer one.
  // Its words: the language this device speaks, brought by FloorApp (lib/i18n/lists.tsx); the one it was used in last comes with the first page.
  const used = (await cookies()).get(LOCALE_COOKIE)?.value
  return (
    <>
      {/* Which device this is, and who is signed in on it: asked while the programs are on their way. */}
      <script dangerouslySetInnerHTML={{ __html: FIRST_QUESTIONS }} />
      <PressLook />
      <FloorApp appVersion={floorAppVersion()} usedIn={isFloorLocale(used) ? used : null} urduFont={URDU_FONT}>
        {children}
      </FloorApp>
    </>
  )
}
