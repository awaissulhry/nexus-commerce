'use client'

/**
 * Overview: the page of every morning. First what to do, each sentence with its button; then what the ads cost and brought; then
 * where it comes from. One choice of days for everything, only "Today so far" is today.
 *
 * The numbers on top come from one read. What stands lower reads after them, each part with its own "not read": a slow part never
 * holds the page, and a part that failed never looks like good news.
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, Download, FileSpreadsheet, Mail } from 'lucide-react'
import type { AdsMonthAnswer } from '@nexus/shared/ads-month'
import { ADS_OVERVIEW_GAPS, type AdsOverviewGapId, type AdsOverviewGaps } from '@nexus/shared/ads-overview'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { Banner, Menu } from '@/design-system/components'
import { Button, InfoTip, Skeleton } from '@/design-system/primitives'
import { downloadBlob } from '@/design-system/lib/download'
import { usePermission } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import '../_parts/parts.css'
import '../campaigns/_manager/manager.css'
import './overview.css'
import { AdsLink, AdsPage, useWhere } from '../_frame'
import { HeadDates } from '../campaigns/_manager/HeadDates'
import { Tiles } from '../_parts/money/Fit'
import { NotRead } from '../_parts/states'
import { useAdsSync } from '../rules-automation/_shared/adsBus'
import { useRead } from '../rules-automation/dayparting/_data/api'
import type { RowsAnswer } from '../rules-automation/negative-targeting/waste/wasteTypes'
import { DaysCard } from './Days'
import { MonthCard } from './Month'
import { Movers } from './Movers'
import { Plan } from './Plan'
import { asked, shopsOf, type Days, type PartProps } from './parts'
import { Gaps, Stands } from './Stands'
import { TableCard, TABLES, type TableView } from './TableCard'
import { Waste } from './Waste'
import { ageOf, CHARTS, tilesOf, type ChartView } from './_model/numbers'

const later = <P extends object>(load: () => Promise<React.ComponentType<P>>) => dynamic(load, { ssr: false })
const ProductWindow = later(() => import('./_windows/ProductWindow').then((m) => m.ProductWindow)), GapWindow = later(() => import('./_windows/GapWindow').then((m) => m.GapWindow)), GoalWindow = later(() => import('./_windows/GoalWindow').then((m) => m.GoalWindow)), EbayPause = later(() => import('./_windows/Small').then((m) => m.EbayPause)), MailWindow = later(() => import('./_windows/Small').then((m) => m.MailWindow)), StartGuide = later(() => import('./_windows/Small').then((m) => m.StartGuide))

const PATH = '/marketing/ads', LOOK_ONLY = 'You may look, not change', DAY = /^\d{4}-\d{2}-\d{2}$/, TITLE = 'Overview', SUB = 'What your ads cost, what they brought, and what needs you today.'
const isGap = (v: string): v is AdsOverviewGapId => (ADS_OVERVIEW_GAPS as readonly string[]).includes(v)

export function Overview() {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), may = usePermission('ads.campaigns.manage'), mayFile = usePermission('ads.export'), held = may ? null : LOOK_ONLY, s = shopsOf(where), q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params])
  const put = useCallback((next: Record<string, string | null>) => {
    // The bar "Where" writes its own part of the address: only these words change here.
    const p = new URLSearchParams(window.location.search); for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) }
    const text = p.toString(); router.replace(`${PATH}${text ? `?${text}` : ''}`, { scroll: false })
  }, [router])
  const from = q.get('from') ?? '', to = q.get('to') ?? '', days = useMemo((): Days | null => (DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : null), [from, to]), chart = CHARTS.find((c) => c.value === q.get('chart'))?.value ?? 'money', by = (TABLES.find((t) => t.value === q.get('by'))?.value ?? null) as TableView | null, win = q.get('win'), open = q.get('open')

  // ── the numbers on top; the rest waits for them ──
  const summary = useRead<AdsPlacesSummary>(where.ready ? `places/summary?${asked(where, days, { split: where.split })}` : null, { every: 600_000 }), sum = summary.data, go = !!sum || !!summary.error, shop = s.amazon || s.ebay
  const bar = useRead<AdsTopBar>(go ? 'top-bar' : null, { every: 120_000 }), month = useRead<AdsMonthAnswer>(go && shop ? 'money-pages/month' : null, { every: 600_000 }), gaps = useRead<AdsOverviewGaps>(go && shop ? `overview/gaps?${asked(where, null)}` : null)
  // The searches without a sale are counted for one market of Amazon, or for all of them.
  const amazon = where.places.filter((p) => p.channel.toUpperCase() === 'AMAZON'), every = where.choice.markets === null && where.choice.places === null, market = every ? null : amazon.length === 1 ? amazon[0]!.market : undefined, wasteAsked = s.amazon && market !== undefined, waste = useRead<RowsAnswer>(go && wasteAsked && where.list.state === 'read' ? `waste/rows?${new URLSearchParams({ show: 'wasting', sort: '-spend', pageSize: '25', ...(market ? { market } : {}) })}` : null)
  const again = useCallback(() => { void summary.again(); void month.again(); void gaps.again() }, [summary.again, month.again, gaps.again]); useAdsSync(['ads.budget.changed', 'ads.guardrail.changed'], again)
  const [ids, setIds] = useState<string[]>([]), product = useCallback((id: string, list: string[] = []) => { setIds(list); put({ open: id, tab: null }) }, [put]), part: PartProps = { where, days, summary, go, put }
  const [filing, setFiling] = useState<string | null>(null), [noFile, setNoFile] = useState<string | null>(null)
  const file = async (what: 'page' | 'table') => {
    setFiling(what); setNoFile(null)
    try { const r = await fetch(`${getBackendUrl()}/api/advertising/overview/export?${asked(where, days, { what, by: by ?? 'product' })}`, { cache: 'no-store', credentials: 'include' }); if (!r.ok) throw new Error(r.status === 403 ? 'You may not save files of the ads.' : 'Nexus did not make the file. Try again.'); downloadBlob(await r.blob(), /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? (what === 'page' ? 'ads-overview.xlsx' : 'ads-table.csv')) }
    catch (e) { setNoFile(e instanceof Error && e.message.endsWith('.') ? e.message : 'Nexus did not make the file. Try again.') } finally { setFiling(null) }
  }
  useEffect(() => { if (win === 'block' && !wasteAsked && where.list.state === 'read') put({ win: null }) }, [win, wasteAsked, where.list.state, put])

  const heldFile = !mayFile ? 'You may not save files' : filing ? 'One moment…' : null
  const page = { title: TITLE, subtitle: SUB, where: { split: true }, actions: <><HeadDates days={days} onDays={(d) => put({ from: d?.from ?? null, to: d?.to ?? null })} /><Menu align="right" triggerProps={{ className: 'nds-btn sm' }} label={<><Download size={13} aria-hidden /> {filing ? 'Making the file' : 'Save, send'}</>} items={[{ id: 'x', label: 'This page as Excel', icon: <FileSpreadsheet size={14} aria-hidden />, disabled: !!heldFile, description: heldFile ?? undefined, onSelect: () => void file('page') }, { id: 'c', label: 'Only the table, CSV', icon: <Download size={14} aria-hidden />, disabled: !!heldFile, onSelect: () => void file('table') }, { id: 's', separator: true as const }, { id: 'm', label: 'Send me this every Monday…', icon: <Mail size={14} aria-hidden />, onSelect: () => put({ win: 'mail' }) }, { id: 'w', label: 'Read the last weeks', icon: <CalendarClock size={14} aria-hidden />, onSelect: () => router.push('/marketing/ads/changelog?view=weeks') }]} /></> }
  // No place of this business has ever had ads: there is nothing to count, so the page shows the way.
  if (where.list.state === 'read' && where.list.answer && !where.list.answer.places.some((p) => p.hasAds)) return <AdsPage {...page}><StartGuide /></AdsPage>
  const tiles = sum ? tilesOf(sum, { gaps: gaps.data }) : [], channels = bar.data?.channels, tested = [channels?.amazon?.testMode && s.amazon && 'Amazon', channels?.ebay?.testMode && s.ebay && 'eBay'].filter(Boolean).join(' and '), stopped = [channels?.amazon?.nexus === 'stopped' && s.amazon && 'Amazon', channels?.ebay?.nexus === 'stopped' && s.ebay && 'eBay'].filter(Boolean) as string[]

  return (
    <AdsPage {...page}>
      {noFile && <Banner tone="danger" title={noFile} onDismiss={() => setNoFile(null)} />}
      {tested && <Banner tone="warning" title={`Test mode: nothing goes to ${tested}`} action={<Button size="sm" asChild><AdsLink href="/settings/advertising">Ads settings</AdsLink></Button>}>You can press every button. Nexus writes down what it would do, and sends nothing.</Banner>}
      {stopped.length > 0 && <Banner tone="danger" title={`Nexus is stopped for ${stopped.join(' and ')}`}>Your own changes on Amazon still work. A yes to a question needs Start first{stopped.includes('eBay') ? ', and on eBay nothing can change, not even by you' : ''}. Start stands at the top of the page.</Banner>}
      <Plan {...part} reads={{ month, gaps, waste, bar }} wasteAsked={wasteAsked} held={held} />
      {!sum ? summary.error ? <NotRead what="The numbers of the ads" onRetry={() => void summary.again()} /> : <Tiles metrics={Array.from({ length: 5 }, (_, i) => ({ label: ['Ads cost', 'Sales from ads', 'Ads cost out of all sales', 'Profit after ads', 'Clicks'][i]!, value: '…', hint: 'Reading' }))} />
        : <div className="ads-o-under"><Tiles minTileWidth={tiles.length > 5 ? 176 : 190} linkAs={AdsLink} metrics={tiles.map((t) => ({ label: t.tip ? <>{t.label} <InfoTip tip={t.tip} /></> : t.label, value: t.value, hint: t.hint, accent: t.accent, ...(t.trend && t.trend.length > 2 ? { trend: { values: t.trend, label: `${t.label}, each day` } } : {}), ...(t.delta ? { delta: t.delta.good === null ? { value: t.delta.value, tone: 'neutral' as const } : { value: t.delta.value, positive: t.delta.good } } : {}), ...(t.win ? { onClick: () => put({ win: t.win! }) } : t.chart ? { onClick: () => put({ chart: t.chart === 'money' ? null : t.chart }), active: chart === t.chart && t.chart !== 'money' } : {}) }))} />
          <p className="ads-small ads-sub">{ageOf(sum, where.list.answer?.places ?? [])}{sum.choice.noMarket.length > 0 && ' Google and Meta tell no market, so they are not in these numbers.'}</p></div>}
      <div className="ads-o-split"><DaysCard {...part} view={chart} onView={(v: ChartView) => put({ chart: v === 'money' ? null : v })} /><MonthCard {...part} month={month} held={held} /></div>
      {go ? <TableCard {...part} view={by} month={month} onProduct={product} /> : <Skeleton width="100%" height={320} />}
      <div className="ads-o-split wide"><Movers where={where} go={go} onProduct={(id) => product(id)} /><Waste where={where} put={put} waste={waste} asked={wasteAsked} held={held} win={win === 'block'} /></div>
      <div className="ads-o-split even"><Stands where={where} days={days} go={go} /><Gaps where={where} gaps={gaps} put={put} held={held} /></div>
      {win === 'mail' && <MailWindow held={held} onClose={() => put({ win: null })} />}
      {win === 'plan' && <GoalWindow summary={sum} held={held} onClose={() => put({ win: null })} />}
      {win === 'ebay-pause' && <EbayPause query={where.query} onDone={() => void summary.again()} onClose={() => put({ win: null })} />}
      {win?.startsWith('gap-') && isGap(win.slice(4)) && <GapWindow key={win} id={win.slice(4) as AdsOverviewGapId} where={where} held={held} onDone={() => { void gaps.again(); void summary.again() }} onClose={() => put({ win: null })} />}
      {open && <ProductWindow key={open} id={open} ids={ids} where={where} days={days} tab={q.get('tab')} onTab={(t) => put({ tab: t })} onGo={(id) => put({ open: id })} onClose={() => put({ open: null, tab: null })} />}
    </AdsPage>
  )
}
