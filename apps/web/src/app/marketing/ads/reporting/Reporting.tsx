'use client'

/** Reporting: results in five parts, with one window of days, one choice of places, saved views, and blocks a person arranges. */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Clock, LayoutDashboard, RefreshCw } from 'lucide-react'
import type { AdsHoursAnswer } from '@nexus/shared/ads-insight'
import { EmptyState, Listbox, Tabs } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, marketName, useWhere } from '../_frame'
import { Card } from '../_parts/Card'
import { ReadingLines } from '../_parts/states'
import { whereAsked } from '../_parts/whereAsked'
import { useAddress } from '../_today/useAddress'
import { count, money, percent } from '../campaigns/_manager/format'
import { HeadDates } from '../campaigns/_manager/HeadDates'
import { usePlacesIn, useRead, useSteadyQuery, useSummary } from '../campaigns/_manager/read'
import { COMPARES, compareOf, daysOf, fromOld, lengthOf, TAB_NAME, TAB_SAYS, TABS, tabOf, yearBefore, type Days } from './address'
import { Brand } from './Brand'
import { Business } from './Business'
import { Explorer } from './Explorer'
import { Hours, HEAT_DAYS } from './Hours'
import { todayOf } from './hourWords'
import { Reports } from './Reports'
import { useCampaigns } from './useCampaigns'
import { ViewMenu } from './ViewMenu'
import { applyKeys, storedKeys, viewAddress } from './views'
import type { ReportingView } from './views-api'
import '../campaigns/_manager/manager.css'
import '../_insight/insight.css'

const before = (d: Days): Days => { const n = lengthOf(d) * 86_400_000, to = (s: string) => new Date(Date.parse(`${s}T00:00:00Z`) - n).toISOString().slice(0, 10); return { from: to(d.from), to: to(d.to) } }

export function Reporting({ reports }: { /** How many reports there are. */ reports: number }) {
  const router = useRouter()
  const [q, put] = useAddress(fromOld), where = useWhere(), tab = tabOf(q.get('tab')), ready = where.ready && where.list.state !== 'reading', amazon = whereAsked('amazon', where), query = useSteadyQuery(where)
  const days = daysOf(q), how = compareOf(q.get('cmp')), n = lengthOf(days), [arrange, setArrange] = useState(false), [round, setRound] = useState(0), [stamp, setStamp] = useState(0), bare = useRef(q.toString() === '')
  const money_ = tab === 'business' && ready, summary = useSummary(query, days, where.split, money_), other = useSummary(query, how === 'year' ? yearBefore(days) : before(days), 'none', money_ && how !== 'none'), places = usePlacesIn(days, money_), campaigns = useCampaigns(query, days, ready && tab === 'explorer')
  // The markets of the hours: the chosen ones of Amazon with ads, the most money first.
  const markets = (where.list.answer?.places ?? []).filter((p) => p.channel === 'AMAZON' && p.hasAds && p.market && (!amazon.markets || amazon.markets.includes(p.market))).map((p) => p.market!), asked = q.get('hm'), market = asked && markets.includes(asked) ? asked : markets[0] ?? null
  const hours = useRead<AdsHoursAnswer>(ready && amazon.on && market && tab !== 'reports' ? `/advertising/insight/hours?market=${market}&days=${HEAT_DAYS}` : null, { strict: true }), today = hours.data ? todayOf(hours.data) : null, cur = hours.data?.currency ?? 'EUR'
  const again = useCallback(() => { summary.again(); other.again(); places.again(); campaigns.again(); hours.again(); setRound((x) => x + 1) }, [summary, other, places, campaigns, hours])
  const open = useCallback((v: ReportingView) => {
    if (v.payload.tab === 'market-share') { router.push(`/marketing/ads/analytics${v.payload.market === 'all' ? '' : `?chs=amazon&mks=${v.payload.market}`}`); return }
    // What the part keeps in the browser is written first; then the part is drawn anew and reads it.
    applyKeys(v.payload.tab, storedKeys(v.payload.keys))
    const next = new URLSearchParams(viewAddress(v, tabOf(v.payload.tab))), was = new URLSearchParams(window.location.search)
    put({ ...Object.fromEntries([...was.keys()].map((k) => [k, null])), ...Object.fromEntries(next) }, true); setStamp((x) => x + 1)
  }, [put, router])
  const go = (id: string) => { bare.current = false; put({ tab: id === 'business' ? null : id, view: null, line: null, line2: null }, true) }
  const moves = tab === 'business' || tab === 'brand' || tab === 'hours'
  return (
    <AdsPage where title="Reporting" subtitle={TAB_SAYS[tab]} actions={tab === 'business' || tab === 'explorer' ? <HeadDates days={q.get('from') ? days : null} onDays={(d) => put(d ?? { from: null, to: null })} /> : undefined}>
      <Tabs size="lg" overflow="scroll" ariaLabel="Parts of Reporting" tabs={TABS.map((id) => ({ id, label: TAB_NAME[id], ...(id === 'reports' ? { count: reports } : {}) }))} active={tab} onChange={go} />
      {tab !== 'reports' && <div className="ads-i-bar">
        <ViewMenu tab={tab} q={q} activeId={q.get('view')} bare={bare.current} onOpen={open} onActive={(id) => put({ view: id })} />
        {tab === 'business' && <Listbox size="sm" width={226} ariaLabel="Compare with" value={how} onChange={(v) => put({ cmp: v === 'before' ? null : v })} options={COMPARES(n)} />}
        {tab !== 'hours' && today && <AdsLink className="ads-i-today" href={`/marketing/ads/reporting?tab=hours${asked ? `&hm=${market}` : ''}`}><Clock size={13} aria-hidden /><b>Amazon {marketName(hours.data!.market)} today until {today.until}</b>{today.spend !== null && <span>Spend {money(today.spend, cur, true)}</span>}{today.sales !== null && <span>Sales {money(today.sales, cur, true)}</span>}<span>{count(today.orders)} {today.orders === 1 ? 'order' : 'orders'}</span>{today.acos !== null && <span>ACoS {percent(today.acos)}</span>}<ArrowRight size={12} aria-hidden /></AdsLink>}
        {ready && where.only('ebay') && <span className="ads-sub">eBay gives no number of today.</span>}
        <span className="ads-grow" />
        <Button size="sm" onClick={again}><RefreshCw size={13} aria-hidden /> Read again</Button>
        {moves && <Button size="sm" aria-pressed={arrange} variant={arrange ? 'primary' : undefined} onClick={() => setArrange(!arrange)}><LayoutDashboard size={13} aria-hidden /> {arrange ? 'Done' : 'Move blocks'}</Button>}
      </div>}
      <Part key={`${tab}${stamp}`}>{!ready ? <ReadingLines rows={8} label="where you look" />
        : tab === 'business' ? <Business q={q} put={put} where={where} query={query} days={days} how={how} read={summary} other={how === 'none' ? null : other.data} places={places} arrange={arrange} />
          : tab === 'brand' ? (amazon.on ? <Brand q={q} put={put} markets={amazon.markets} arrange={arrange} round={round} again={again} /> : <OnlyAmazon title="Only Amazon has brand numbers" says="Only Amazon compares your brand with others. Choose Amazon in “Where”." />)
            : tab === 'explorer' ? <Explorer q={q} put={put} where={where} query={query} days={days} campaigns={campaigns} />
              : tab === 'hours' ? (!amazon.on || !market ? <OnlyAmazon title="No hours here" says={amazon.on ? 'No market you chose has ads on Amazon.' : 'Only Amazon sends numbers of each hour. Choose Amazon in “Where”.'} /> : <Hours q={q} put={put} read={hours} market={market} markets={markets} arrange={arrange} />)
                : <Reports q={q} put={put} onlyEbay={where.only('ebay')} />}</Part>
    </AdsPage>
  )
}
const Part = ({ children }: { children: ReactNode }) => <div className="ads-col ads-gap">{children}</div>
const OnlyAmazon = ({ title, says }: { title: string; says: string }) => <Card title={title}><EmptyState title={title} description={says} /></Card>
