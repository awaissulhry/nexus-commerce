'use client'

/**
 * Google and Meta in the Ad Manager: only to look at. Nexus reads them and changes nothing there, so there is no switch and
 * no tick. Their own reads, lists, windows and states stay as they are (`google/`, `meta/`); this puts them in the page.
 */
import { GoogleAdsClient } from '../../../google/GoogleAdsClient'
import { MetaAdsClient } from '../../../meta/MetaAdsClient'

export function LookPage({ channel, days }: { channel: 'google' | 'meta'; days: { start: Date; end: Date } }) {
  return channel === 'google' ? <GoogleAdsClient days={days} /> : <MetaAdsClient days={days} />
}
