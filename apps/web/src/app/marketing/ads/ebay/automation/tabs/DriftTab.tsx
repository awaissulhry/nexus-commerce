'use client'

/**
 * ER3.2 (delta 9) — Drift, lifted verbatim from the v1 client (E-series,
 * verified live): values eBay changed under us vs what Nexus last set.
 * Structural move only — rendering and Re-apply/Accept semantics unchanged.
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, Pill } from '@/design-system/primitives'
import { getEbayAds, postEbayAds } from '../../_lib'
import { AdsLink } from '../../../_frame'
import { money } from '../../../campaigns/_grid/format'
import { ruleCurrency } from '../_lib/rules'
import { pillTone } from '../../../_shared/pillTone'
import { NEEDS_MONEY } from '../../../_shared/whole'

interface DriftRow {
  campaignId: string; externalCampaignId: string; campaignName: string; marketplace: string
  kind: 'ad_rate' | 'budget' | 'ad_removed'; listingId: string | null; title?: string | null
  /** Both left out: this person may not see money. */
  nexusValue?: number; ebayValue?: number | null; setAt: string; sourceAction: string
}

const value = (d: DriftRow, v: number | null | undefined) => (v === undefined ? 'hidden' : v === null ? 'gone' : d.kind === 'budget' ? money(v, ruleCurrency(d.marketplace)) : `${v}%`)
const KIND: Readonly<Record<DriftRow['kind'], string>> = { ad_rate: 'Rate', budget: 'Budget', ad_removed: 'Listing is out' }

export function DriftTab({ busy, act, bump }: { busy: boolean; act: (fn: () => Promise<unknown>, done?: string) => Promise<void>; bump: number }) {
  const [drifts, setDrifts] = useState<DriftRow[]>([])
  const reload = useCallback(async () => {
    setDrifts((await getEbayAds<{ drifts: DriftRow[] }>('/reconciliation')).drifts)
  }, [])
  useEffect(() => { reload().catch(() => {}) }, [reload, bump])

  return (
    <div className="nds-card h10-cardstack eb-rowlist">
      <p className="hd plain">
        Somebody changed these at eBay, or eBay did it itself. <b>Put ours back</b> sends the value of Nexus to eBay at once. <b>Keep theirs</b> takes the value of eBay as the right one: Nexus works on from there. More of this stands under <AdsLink className="ads-link" href="/marketing/ads/settings?tab=trust">Trust</AdsLink>.
      </p>
      {drifts.length === 0 ? (
        <div className="empty ctr">Nothing was changed at eBay: all is as Nexus set it.</div>
      ) : drifts.map((d) => (
        <div key={`${d.campaignId}-${d.kind}-${d.listingId ?? 'campaign'}`} className="eb-row">
          <Pill tone={pillTone(d.kind === 'ad_removed' ? 'warn' : 'arch')}>{KIND[d.kind]}</Pill>
          <span className="nm6">{d.campaignName}</span>
          <span className="dim">{d.title ?? d.listingId ?? ''}</span>
          <span>
            Nexus set <b>{value(d, d.nexusValue)}</b> ({new Date(d.setAt).toLocaleDateString('en-GB')}) · eBay now <b>{value(d, d.ebayValue)}</b>
          </span>
          <span className="grow" style={{ flex: 1 }} />
          <Button variant="primary" size="sm" heldReason={d.nexusValue === undefined ? NEEDS_MONEY : null} disabled={busy} onClick={() => void act(() => postEbayAds('/reconciliation/repair', { campaignId: d.campaignId, kind: d.kind, listingId: d.listingId, action: 'reapply' }), 'The value of Nexus is back at eBay.')}>Put ours back</Button>
          <Button size="sm" heldReason={d.nexusValue === undefined ? NEEDS_MONEY : null} disabled={busy} onClick={() => void act(() => postEbayAds('/reconciliation/repair', { campaignId: d.campaignId, kind: d.kind, listingId: d.listingId, action: 'accept' }), 'The value of eBay stays.')}>Keep theirs</Button>
        </div>
      ))}
    </div>
  )
}
