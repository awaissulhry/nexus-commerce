'use client'

/**
 * Ad Manager: everything that is advertised, at seven levels, on every channel and market, in one list. The numbers above
 * it say what the ads cost and brought; every change is made here and seen before it is saved.
 *
 *   view     the level, the filters, the columns, the order and the page: in the address (`view.ts`)
 *   where    channels and markets: the bar in the head (`_where`)
 *   reads    the list, the tiles and the counts at once; the comparison and the names after them (`read.ts`)
 *   windows  each one is its own part of the program and comes when it is opened
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Clock, Info, Plus, RefreshCw, Workflow } from 'lucide-react'
import type { AdsManagerLevel } from '@nexus/shared/ads-manager'
import { isAdsTestMode } from '@nexus/shared/ads-places'
import { Banner, Tabs } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import { Button, Skeleton } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsPage, useWhere } from '../../_frame'
import { useSteadyCounts } from '../../_parts/steadyCounts'
import { whenWords, ymd } from './format'
import { HeadDates, rangeOf } from './HeadDates'
import { LEVELS, levelWords } from './levels'
import { useLevelList } from './LevelList'
import { MoneyMap } from './MoneyMap'
import { ageWords, type MetricKey, metricsFromOld, metricsOf, tilesOf, twoLines } from './overview'
import { NotRead, Reading } from './parts'
import { usePlacesIn, useSteadyQuery, useSummary, useTabs } from './read'
import type { Outcome } from './send'
import { Stamps } from './stamps'
import { keepIn, stored } from './stored'
import { NONE, Tiles, TilesReading } from './Tiles'
import { useView } from './useView'
import './manager.css'

const ManagerGraph = dynamic(() => import('./ManagerGraph').then((m) => m.ManagerGraph), { ssr: false, loading: () => <Skeleton height={290} /> })
const LookPage = dynamic(() => import('./look/LookPage').then((m) => m.LookPage), { ssr: false, loading: () => <Reading label="campaigns" /> })
const EbayListings = dynamic(() => import('./EbayListings').then((m) => m.EbayListings), { ssr: false, loading: () => <Reading label="the listings of eBay" /> })
const RuleDock = dynamic(() => import('./RuleDock').then((m) => m.RuleDock), { ssr: false, loading: () => <span className="am-dock-edge" aria-hidden /> })

const ADS = '/marketing/ads'
const LINES_KEY = 'nexus.ads.manager.lines'

export function AdManager() {
  const router = useRouter()
  const phone = useCardList()
  const where = useWhere()
  const { view, set, replace } = useView()
  const { level } = view
  const query = useSteadyQuery(where)
  const onlyEbay = where.only('EBAY'), look = where.only('GOOGLE') ? 'google' as const : where.only('META') ? 'meta' as const : null
  // eBay's listings have a list of their own: also the ones without an ad (`EbayListings.tsx`).
  const listings = onlyEbay && level === 'ads'
  const ready = where.ready && !look

  // ── reads ──
  const summary = useSummary(query, view.days, where.split, ready)
  const tabs = useTabs(query, view.days, ready)
  const levels = useRef<HTMLDivElement>(null)
  useSteadyCounts(levels, JSON.stringify(tabs.data?.tabs ?? null))
  const own = usePlacesIn(view.days, ready && !!view.days)
  const places = view.days ? own.data : where.list.answer
  const testMode = where.places.some((p) => isAdsTestMode(p.whyReadOnly))
  const [dock, setDock] = useState(false)
  // On eBay the tab counts listings, with an ad or without; the server counts ads, and a listing can have two.
  const [listed, setListed] = useState<number | null>(null)
  // The same set as long as the markets are the same: a new one empties what is ticked in the list.
  const names = where.markets.join(), chosen = useMemo(() => (names ? new Set(names.split(',')) : null), [names])
  const [graphLines, setGraphLines] = useState<MetricKey[]>(['spend', ''])
  useEffect(() => { setGraphLines(stored(LINES_KEY, (x) => (Array.isArray(x) ? (x as string[]) : []), stored('h10-am-graph-metrics', metricsFromOld, [])).slice(0, 2)) }, [])

  // ── the numbers above ──
  const tiles = useMemo(() => (summary.data ? tilesOf(summary.data) : null), [summary.data])
  const onGraph = useMemo(() => (summary.data ? twoLines(metricsOf(summary.data), graphLines).map((m) => m.key) : []), [summary.data, graphLines])

  // These four stay the same function, so that the tiles, the money table and the graph are not drawn again by a filter.
  const pickLines = useCallback((l: MetricKey[]) => { setGraphLines(l); keepIn(LINES_KEY, l) }, [])
  const hideGraph = useCallback(() => set({ graph: false }), [set])
  const pressTile = useCallback((key: MetricKey) => { pickLines(onGraph.includes(key) ? onGraph : [key, onGraph[0]!]); set({ graph: true }) }, [onGraph, pickLines, set])

  // ── the list ──
  const whole = useMemo(() => ({ tacos: tiles?.find((t) => t.key === 'tacos')?.value, profit: tiles?.find((t) => t.key === 'profit')?.value }), [tiles])
  const counted = useCallback((_: readonly Outcome[]) => tabs.again(), [tabs.again])
  const { lines, answer, list: ours, tools, again: listAgain, changed, notes, overlays, open } = useLevelList({
    view, set, replace, query, ready: ready && !listings, phone, onlyEbay, testMode, channels: where.channels, onChannel: (channel) => where.set({ channels: [channel.toLowerCase()] }), onEverywhere: () => where.clear(), whole, all: tabs.data?.tabs[level] ?? null, dock, onChanged: counted,
  })
  const again = useCallback(() => { listAgain(); summary.again(); tabs.again() }, [listAgain, summary.again, tabs.again])

  const range = rangeOf(view.days)
  const dates = <HeadDates days={view.days} onDays={(days) => set({ days })} />
  const page = (children: ReactNode) => <AdsPage title="Ad Manager" subtitle="Everything you advertise, in one place." where actions={dates}>{children}</AdsPage>
  if (look) return page(<LookPage channel={look} days={range} />)

  const own30 = { from: view.days?.from ?? places?.window.from ?? ymd(range.start), to: view.days?.to ?? places?.window.to ?? ymd(range.end) }
  const list = listings ? <EbayListings onCount={setListed} q={view.q} onWords={(q) => set({ q })} markets={chosen} days={own30} phone={phone} testMode={testMode} tools={tools} onChanged={changed} /> : ours

  const age = answer && places ? ageWords(places.places.filter((p) => answer.places.some((x) => x.id === p.id))) : ''
  const shown = <>
    <Stamps channels={where.channels} />
    <div className="am-levels" ref={levels}>
      <Tabs ariaLabel="Show by" overflow="scroll" active={level} onChange={(l) => set({ level: l as AdsManagerLevel })} tabs={LEVELS.filter((l) => l !== 'portfolios' || !onlyEbay).map((l) => ({ id: l, label: levelWords(l, onlyEbay).tab, count: (onlyEbay && l === 'ads' ? listed : tabs.data?.tabs[l]) ?? undefined }))} />
      <div className="r"><Button size="sm" onClick={() => router.push(onlyEbay ? `${ADS}/ebay/automation/rules/new` : `${ADS}/rules-automation/bid/new-bid`)}><Workflow size={13} aria-hidden /> New rule</Button><Button size="sm" variant="primary" onClick={() => router.push(`${ADS}/create`)}><Plus size={14} aria-hidden /> New campaign</Button></div>
    </div>
    {testMode && <Banner tone="warning" title="Test mode: nothing on this page goes to the shops" action={<Button size="sm" onClick={() => router.push('/marketing/ads/settings?tab=connections')}>Change it in Ads settings</Button>}>You can try every button. Changes stay in Nexus.</Banner>}
    {summary.error && !summary.data ? <NotRead what="The numbers" why={summary.error} again={() => summary.again()} />
      : tiles ? <Tiles tiles={tiles} days={summary.data!.comparison?.days ?? null} on={view.graph ? onGraph : NONE} onPress={pressTile} />
        : <TilesReading />}
    {view.graph && summary.data ? <ManagerGraph summary={summary.data} lines={graphLines} onLines={pickLines} onHide={hideGraph} /> : <MoneyMap places={places} summary={summary.data} error={where.list.error ?? own.error} />}
    {onlyEbay && level === 'campaigns' && <p className="am-help"><Clock size={14} aria-hidden /><span>eBay gives no numbers by hour, by place or by portfolio, and no number of today: a budget shows what was used yesterday. Fees can still move for 72 hours.</span></p>}
    {level === 'campaigns' && view.set === 'new' && <p className="am-help"><Info size={14} aria-hidden /><span>Amazon counts new buyers only for Sponsored Brands and Display: people who did not buy from you in the last 12 months.</span></p>}
    {level === 'portfolios' ? <div className="am-docked" data-open={dock || undefined}><div className="main">{list}</div><RuleDock open={dock} onOpen={setDock} onPlace={(rule) => open({ kind: 'where', rule })} /></div> : list}
    {notes}
    <p className="am-foot"><Button size="xs" onClick={again}><RefreshCw size={11} aria-hidden /> Read again</Button><span>{age} {lines.error && answer ? `The last reading failed: ${lines.error} You see the numbers of ${whenWords(lines.at ? new Date(lines.at).toISOString() : null)}.` : ''} Every currency has its own total: Nexus never changes one money into another.</span></p>
    {overlays}
  </>
  return page(shown)
}
