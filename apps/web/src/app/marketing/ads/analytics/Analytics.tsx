'use client'

/**
 * Analytics: what buyers search on Amazon and how much of it we get, the searches where two of our own campaigns want the same buyer,
 * and the groups of people. Every row has one button that does something. eBay does not say what all buyers search.
 */
import { useCallback, useRef } from 'react'
import { PackageSearch, RefreshCw } from 'lucide-react'
import type { AdsClashesAnswer, AdsMarketAnswer } from '@nexus/shared/ads-insight'
import { EmptyState, Listbox, Tabs, ToolbarButton } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, AdsPage, marketName, useWhere } from '../_frame'
import { Card } from '../_parts/Card'
import { ReadingLines } from '../_parts/states'
import { whereAsked } from '../_parts/whereAsked'
import { useAddress } from '../_today/useAddress'
import { useLastPart } from '../_today/useLastPart'
import { useWriteBlockOf } from '../_shell/WriteBlocked'
import { useRead } from '../campaigns/_manager/read'
import { useAdsSync } from '../rules-automation/_shared/adsBus'
import { weekWords } from '../rules-automation/keyword-tracker/rank'
import { Audiences } from './Audiences'
import { Market } from './Market'
import { fromOld } from './marketWords'
import { Ours } from './Ours'
import { useClashActs } from './useClashActs'
import { useSearchActs } from './useSearchActs'
import '../_insight/insight.css'

const SUB = { market: 'What buyers search, how much of it you get, and what to do about it.', ours: 'Searches where two of your own campaigns want the same buyer.', audiences: 'Show ads to a group of people, not only to a search.' } as const
type Tab = keyof typeof SUB
const LATER = ['ours', 'audiences']
const NOTE = { full: undefined, thin: 'Amazon sent too little', broken: 'Read in a wrong way', none: undefined } as const

export function Analytics() {
  const [q, put] = useAddress(fromOld), where = useWhere(), amazon = whereAsked('amazon', where), ebay = where.has('ebay'), ready = where.ready && where.list.state !== 'reading', raw = q.get('tab') ?? 'market', tab: Tab = raw in SUB ? (raw as Tab) : 'market', week = q.get('week')
  const keepPart = useLastPart('analytics', 'tab', LATER, put)
  const held = usePermission('ads.campaigns.manage') ? null : 'Needs the permission to change campaigns', on = ready && amazon.on, of = amazon.markets?.length ? `markets=${amazon.markets.join(',')}` : ''
  const market = useRead<AdsMarketAnswer>(on && tab !== 'ours' ? `/advertising/insight/market?${of}${week ? `&week=${week}` : ''}` : null, { strict: true }), clashes = useRead<AdsClashesAnswer>(on ? `/advertising/insight/clashes?${of}` : null, { strict: true })
  const again = useRef<() => void>(() => {}); again.current = () => { market.again(); clashes.again() }
  const after = useCallback(async () => { again.current() }, []), searches = useSearchActs({ after }), ours = useClashActs({ after })
  // A bid that changed somewhere else shows here too; while a press can still be stopped its own answer stands.
  useAdsSync(['ads.bid.changed', 'ads.rule.changed'], () => again.current(), searches.busy || ours.busy || searches.can.length > 0 || ours.can.length > 0)
  const blocks = useWriteBlockOf(), block = useCallback((m: string): string | null => blocks([m]), [blocks]), heldBids = usePermission('ads.bids.edit') ? null : 'Needs the permission to change bids'
  const n = clashes.data?.totals.reduce((x, m) => x + m.clashes, 0), names = (amazon.markets ?? clashes.data?.totals.map((t) => t.market) ?? []).map(marketName), weeks = market.data?.weeks ?? [], shown = market.data?.week ?? week
  return (
    <AdsPage where title="Analytics" subtitle={SUB[tab]} actions={<>
      {tab === 'market' && on && weeks.length > 0 && <Listbox size="sm" width={204} ariaLabel="Week" value={shown ?? ''} onChange={(w) => put({ week: w, open: null })} options={weeks.map((w) => ({ value: w.week, label: `Week ${weekWords(w.week)}`, ...(NOTE[w.state] ? { note: NOTE[w.state] } : {}) }))} />}
      <ToolbarButton icon={<RefreshCw size={14} />} label="Read again" onClick={() => again.current()} /></>}>
      <Tabs size="lg" overflow="scroll" ariaLabel="Parts of Analytics" tabs={[{ id: 'market', label: 'Market' }, { id: 'ours', label: 'We against ourselves', ...(n ? { count: n } : {}) }, { id: 'audiences', label: 'Audiences (AMC)' }]} active={tab} onChange={(id) => { const part = id === 'market' ? null : id; keepPart(part); put({ tab: part, open: null, view: null }) }} />
      {ready && amazon.on && ebay && tab !== 'audiences' && <p className="ads-small ads-sub">You see Amazon here: eBay does not say what all buyers search.</p>}
      {!ready ? <ReadingLines rows={8} label="where you look" />
        : !amazon.on && tab !== 'audiences' ? <Card title="Only Amazon has these numbers"><EmptyState icon={<PackageSearch size={24} aria-hidden />} title="eBay does not show what all buyers search" description="eBay gives numbers only for your own listings and keywords. You find them in the Ad Manager." action={<span className="ads-row"><Button asChild><AdsLink href="/marketing/ads/campaigns?chs=ebay">Open eBay in the Ad Manager</AdsLink></Button><Button variant="primary" onClick={() => where.set({ channels: ['amazon'], markets: null, places: null })}>Show Amazon</Button></span>} /></Card>
          : tab === 'ours' ? <Ours key={of} q={q} put={put} read={clashes} names={names.length ? names : ['Amazon']} t={ours} held={held} />
            : tab === 'audiences' ? <Audiences market={market} />
              : <Market key={of} q={q} put={put} read={market} t={searches} held={held} heldBids={heldBids} block={block} />}
    </AdsPage>
  )
}
