'use client'

/**
 * Settings › Sharing — assortments this business shares, shares it offered, and shares offered to it,
 * with the first copy (plan docs/2026-09-16-assortment-engine-plan.md §19); and stock it lends or
 * borrows, with the product switch (shared stock plan docs/2026-09-19-shared-stock-plan.md §4).
 *
 * Only an owner of the business acts. Everyone else sees the same lists and one sentence saying why
 * there are no actions (plan §7.1 rule 9: a reason, never a disabled button). The API checks the same
 * thing again; this page never decides what is allowed on its own.
 */
import { useCallback, useEffect, useState } from 'react'
import { Banner } from '@/design-system/components'
import { Button, FilterChip } from '@/design-system/primitives'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { AssortmentsPanel } from './AssortmentsPanel'
import { IncomingPanel, OutgoingPanel } from './SharesPanels'
import { BorrowPanel, LendPanel } from './StockPanels'
import { sharingApi, SharingError, type Assortment, type Share } from './sharingApi'
import type { Grant } from './stockPoolApi'
import './sharing.css'

/** The five parts, each with its own address (`?part=lend`). */
const PARTS = [['assortments', 'Assortments'], ['outgoing', 'Shared by this business'], ['incoming', 'Shared with this business'], ['lend', 'Stock you lend'], ['borrow', 'Stock you borrow']] as const
type TabId = (typeof PARTS)[number][0]
export type Access = { state: 'checking' } | { state: 'owner'; business: string } | { state: 'member'; business: string }

export default function SharingClient() {
  const { activeProfile } = useProfileScope()
  const params = useSearchParams(), router = useRouter(), pathname = usePathname()
  const tab: TabId = PARTS.find(([id]) => id === params.get('part'))?.[0] ?? 'assortments'
  const setTab = (id: TabId) => router.replace(`${pathname}?part=${id}`, { scroll: false })
  const [assortments, setAssortments] = useState<Assortment[] | null>(null)
  const [shares, setShares] = useState<{ outgoing: Share[]; incoming: Share[] } | null>(null)
  const [grants, setGrants] = useState<{ lending: Grant[]; borrowing: Grant[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [denied, setDenied] = useState(false)

  const access: Access = !activeProfile ? { state: 'checking' }
    : activeProfile.isOwner ? { state: 'owner', business: activeProfile.name } : { state: 'member', business: activeProfile.name }

  const load = useCallback(async () => {
    setError(null)
    try {
      const [a, s, g] = await Promise.all([
        sharingApi<{ assortments: Assortment[] }>('assortments'),
        sharingApi<{ outgoing: Share[]; incoming: Share[] }>('assortment-shares'),
        sharingApi<{ lending: Grant[]; borrowing: Grant[] }>('stock-pool/grants'),
      ])
      setAssortments(a.assortments)
      setShares({ outgoing: s.outgoing, incoming: s.incoming })
      setGrants({ lending: g.lending, borrowing: g.borrowing })
    } catch (err) {
      // A permission refusal is not a failure to load: say who can open this page instead.
      if (err instanceof SharingError && err.status === 403) setDenied(true)
      else setError(err instanceof Error ? err.message : 'Shared products could not be loaded.')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  if (!WORKSPACES_ENABLED) {
    return <div className="shared-products"><Banner title="Businesses are not turned on">Shared products work between businesses.</Banner></div>
  }

  if (denied) {
    return <div className="shared-products">
      <Banner tone="info" title="Shared products are not available to you here">Ask an owner of {activeProfile?.name ?? 'this business'} for access to business settings.</Banner>
    </div>
  }

  const counts: Record<TabId, number | undefined> = {
    assortments: assortments?.length, outgoing: shares?.outgoing.length, incoming: shares?.incoming.length, lend: grants?.lending.length, borrow: grants?.borrowing.length,
  }

  return <div className="shared-products">
    {access.state === 'member' && <Banner tone="info" title="You can view shared products and stock here">Only an owner of {access.business} can create assortments, share them, lend stock, answer offers, copy products or switch a product's stock.</Banner>}
    {error && <Banner tone="danger" title="Shared products could not be loaded" action={<Button size="sm" onClick={() => { void load() }}>Try again</Button>}>{error}</Banner>}
    <div className="shared-products-chips" role="group" aria-label="Part of shared products">{PARTS.map(([id, label]) => <FilterChip key={id} pressed={tab === id} count={counts[id] ?? (error ? '—' : '…')} onClick={() => setTab(id)}>{label}</FilterChip>)}</div>
    {/* After a failed load the banner says what happened; a panel saying "Loading…" beside it would not be true. */}
    {!(error && (!assortments || !shares || !grants)) && <div className="shared-products-panel" data-wide={tab === 'incoming' || tab === 'borrow' || undefined}>
      {tab === 'assortments' && <AssortmentsPanel access={access} assortments={assortments} shares={shares} onChanged={load} onShared={async () => { await load(); setTab('outgoing') }} />}
      {tab === 'outgoing' && <OutgoingPanel access={access} assortments={assortments} shares={shares?.outgoing ?? null} onChanged={load} onCreateAssortment={() => setTab('assortments')} />}
      {tab === 'incoming' && <IncomingPanel access={access} shares={shares?.incoming ?? null} onChanged={load} />}
      {tab === 'lend' && <LendPanel access={access} grants={grants?.lending ?? null} onChanged={load} />}
      {tab === 'borrow' && <BorrowPanel access={access} grants={grants?.borrowing ?? null} onChanged={load} />}
    </div>}
  </div>
}
