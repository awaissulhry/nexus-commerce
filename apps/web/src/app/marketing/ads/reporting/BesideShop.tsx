'use client'

/** Under the report Campaigns: the ads beside all sales of the shop, and the sales that came only from ads (two guesses of a person). */
import { useEffect, useState } from 'react'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { AdsLink, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { money, percent, readNumber } from '../campaigns/_manager/format'
import { serverWords } from '../_shared/serverWords'
import { NEEDS_MONEY } from '../_shared/whole'
import { curOf } from '../rules-automation/_searches/words'
import type { Days } from './address'
import { fetchBusinessContext, type BusinessContext } from './business-api'

/** Absent: hidden from this person, and never a zero. */
const cash = (v: number | undefined, currency: string) => (v === undefined ? '–' : money(Math.round(v * 100), currency, true)), part = (v: number | null | undefined, digits?: number) => (v == null ? '–' : percent(v * 100, digits))
export function BesideShop({ days, markets }: { days: Days; markets: readonly string[] }) {
  const [a, setA] = useState<BusinessContext | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), of = markets.join()
  useEffect(() => { const stop = new AbortController(); fetchBusinessContext({ ...days, marketplaces: of ? of.split(',') : [] }, stop.signal).then((x) => { setA(x); setError(null) }, (e: unknown) => { if (!stop.signal.aborted) setError((e as Error).message) }); return () => stop.abort() }, [days.from, days.to, of, round]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = a?.totals, hides = !!t && (t.adSpend === undefined || t.totalSales === undefined), cur = a?.currency ?? 'EUR', rows = a?.byMarket.filter((m) => m.totalSales || m.adSpend) ?? []
  return (
    <Card title="Beside all shop sales" sub={t && t.adShare != null ? `Amazon: ads are ${part(t.adShare, 0)} of all sales. Ads cost ${part(t.tacos)} of all sales.` : 'Amazon, with and without ads'}>
      {error && !a ? (error.startsWith(NEEDS_MONEY) ? <p className="ads-sub">{error}</p> : <NotRead what="The shop sales" onRetry={() => setRound((x) => x + 1)}>{error}</NotRead>) : !a ? <Skeleton height={200} /> : !rows.length ? <p className="ads-sub">Nexus has no shop sales of these days.</p>
        : <Table narrow="mid" label="Beside all sales" columns={['Market', 'Ads cost', 'All sales', 'ACoS', 'Of all sales', 'From ads']} widths={['22%', '16%', '18%', '13%', '16%', '15%']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={rows.map((m) => { const c = m.currency ?? cur; return { id: m.marketplace, cells: [<b key="b">{marketName(m.marketplace)}</b>, cash(m.adSpend, c), cash(m.totalSales, c), part(m.acos), part(m.tacos), part(m.adShare, 0)] } })} />}
      {hides && <p className="ads-small ads-sub">{NEEDS_MONEY}: {t!.totalSales === undefined ? 'all sales of the shop, and what is made of them,' : 'what the ads cost and sold, and what is made of it,'} are hidden.</p>}
      {a && a.wasted.terms > 0 && a.wasted.amount !== undefined && <div className="ads-row"><span className="ads-sub ads-grow">{a.wasted.terms} searches cost {cash(a.wasted.amount, cur)} and brought no order (from {a.wasted.minClicks} clicks on).</span><Button size="sm" asChild><AdsLink href="/marketing/ads/rules-automation/negative-targeting">See them</AdsLink></Button></div>}
    </Card>
  )
}

interface Guess { rows: Array<{ campaignId: string; name: string; marketplace: string | null; branded: boolean; spendCents: number; adSalesCents: number; roas: number | null; incrementalityFactor: number; incrementalSalesCents: number; iroas: number | null }> }
const KEY = 'nexus.ads.brandwords', SHOWN = 6
/** Nobody measured this: it is a sum with two guesses, and the page says so everywhere. */
export function OnlyByAds() {
  const [days, setDays] = useState('30'), [words, setWords] = useState(''), [brand, setBrand] = useState('30'), [other, setOther] = useState('85'), [a, setA] = useState<Guess | null>(null), [error, setError] = useState<string | null>(null), [all, setAll] = useState(false), [round, setRound] = useState(0)
  useEffect(() => { try { setWords(window.localStorage.getItem(KEY) ?? '') } catch { /* for this visit */ } }, [])
  const share = (s: string) => { const n = readNumber(s); return n === null || n > 100 ? null : n / 100 }, b = share(brand), o = share(other)
  useEffect(() => {
    if (b === null || o === null) return
    const stop = new AbortController(), t = window.setTimeout(() => {
      void fetch(`${getBackendUrl()}/api/advertising/incrementality?${new URLSearchParams({ windowDays: days, brandedFactor: String(b), nonBrandedFactor: String(o), ...(words.trim() ? { brandTerms: words.trim() } : {}) })}`, { cache: 'no-store', signal: stop.signal })
        .then(async (r) => { const x = (await r.json().catch(() => null)) as (Guess & { error?: unknown }) | null; if (!r.ok || !x?.rows) throw new Error(serverWords(x?.error, { status: r.status })); setA(x); setError(null) }).catch((e: unknown) => { if (!stop.signal.aborted) setError((e as Error).message) })
    }, 300)
    return () => { window.clearTimeout(t); stop.abort() }
  }, [days, words, b, o, round])
  const keep = (s: string) => { setWords(s); try { window.localStorage.setItem(KEY, s) } catch { /* for this visit */ } }
  const csv = () => { const q = (s: string) => `"${s.replace(/"/g, '""')}"`, lines = [['Campaign', 'Market', 'Words', 'Spend', 'From ads', 'Your guess', 'Only by ads', 'For each 1 of ads'].join(','), ...a!.rows.map((r) => [q(r.name), r.marketplace ?? '', r.branded ? 'Brand' : 'Other', (r.spendCents / 100).toFixed(2), (r.adSalesCents / 100).toFixed(2), r.incrementalityFactor, (r.incrementalSalesCents / 100).toFixed(2), r.iroas?.toFixed(2) ?? ''].join(','))], url = URL.createObjectURL(new Blob(['\ufeff', lines.join('\r\n')], { type: 'text/csv' })), l = document.createElement('a'); l.href = url; l.download = `only-by-ads-${days}-days.csv`; l.click(); URL.revokeObjectURL(url) }
  // Money of two currencies is never one sum: the one with the most of it stands on top, each line keeps its own.
  const sums = new Map<string, { spend: number; sales: number; only: number }>()
  for (const r of a?.rows ?? []) { const c = curOf({ market: r.marketplace ?? 'IT' }), x = sums.get(c) ?? { spend: 0, sales: 0, only: 0 }; sums.set(c, { spend: x.spend + r.spendCents, sales: x.sales + r.adSalesCents, only: x.only + r.incrementalSalesCents }) }
  const [cur, t] = [...sums].sort((x, y) => y[1].spend - x[1].spend)[0] ?? ['EUR', { spend: 0, sales: 0, only: 0 }], others = [...sums.keys()].filter((c) => c !== cur), shown = a ? (all ? a.rows : a.rows.slice(0, SHOWN)) : []
  return (
    <Card title="Sales that only came from ads" sub="Some sales come also without ads. You guess how many, Nexus does the sum. Only a real test can measure it." right={<div className="ads-row tight"><Listbox size="sm" width={106} ariaLabel="Days" value={days} onChange={setDays} options={['7', '14', '30', '60', '90'].map((v) => ({ value: v, label: `${v} days` }))} /><Button size="sm" heldReason={a?.rows.length ? null : 'Nothing to take'} onClick={csv}>CSV</Button></div>}>
      <div className="ads-three"><Field label="Words of your brand" hint="As they stand in the names of campaigns"><Input value={words} placeholder="brand, one more" onChange={(e) => keep(e.target.value)} /></Field><Field label="Your guess: brand words" hint="So many need the ad" error={b === null ? '0 to 100' : undefined}><Input suffix="%" inputMode="decimal" value={brand} onChange={(e) => setBrand(e.target.value)} /></Field><Field label="Your guess: other words" hint="So many need the ad" error={o === null ? '0 to 100' : undefined}><Input suffix="%" inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value)} /></Field></div>
      {error && !a ? <NotRead what="The campaigns" onRetry={() => setRound((x) => x + 1)}>{error}</NotRead> : !a ? <Skeleton height={180} /> : !t.sales ? <p className="ads-sub">No sale from ads in these days.</p> : <>
        {error && <Banner tone="warning" title="These are the numbers from before">{error}</Banner>}
        <div className="ads-row"><span className="ads-i-big">about {percent((t.only / t.sales) * 100, 0)}</span><span className="ads-sub">with your two guesses: {money(t.only, cur, true)} of {money(t.sales, cur, true)}. Nexus starts with 30% and 85%.{words.trim() ? '' : ' Without words of your brand every campaign counts as “Other”.'}{others.length ? ` Without the markets that pay in ${others.join(' and ')}.` : ''}</span></div>
        <Table narrow="mid" label="By campaign" columns={['Campaign', 'Words', 'Spend', 'From ads', 'Only by ads', 'For each 1 of ads']} widths={['31%', '11%', '12%', '14%', '16%', '16%']} align={[undefined, undefined, 'right', 'right', 'right', 'right']} rows={shown.map((r) => ({ id: r.campaignId, cells: [<b key="b" className="ads-i-long">{r.name}</b>, r.branded ? 'Brand' : 'Other', money(r.spendCents, curOf({ market: r.marketplace ?? 'IT' }), true), money(r.adSalesCents, curOf({ market: r.marketplace ?? 'IT' }), true), money(r.incrementalSalesCents, curOf({ market: r.marketplace ?? 'IT' }), true), r.iroas === null ? '–' : money(Math.round(r.iroas * 100), curOf({ market: r.marketplace ?? 'IT' }))] }))} />
        {a!.rows.length > SHOWN && <div><Button size="sm" variant="link" onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${a!.rows.length} campaigns`}</Button></div>}</>}
    </Card>
  )
}
