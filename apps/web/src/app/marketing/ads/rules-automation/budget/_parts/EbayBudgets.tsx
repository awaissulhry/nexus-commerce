'use client'

/** Budgets on eBay: only keyword campaigns have one. The numbers are typed here and go to eBay when a person saves; the month of all eBay ads stands beside them. */
import { useMemo, useState } from 'react'
import { Banner, BurnDownChart, EmptyState, type BurnDownPoint } from '@/design-system/components'
import { EditModeBar } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { AdsLink, ChannelMark, marketName, type Where } from '../../../_frame'
import { Card } from '../../../_parts/Card'
import { ebayMarket } from '../../../_shared/ebayMarket'
import { heldMarkets, heldOf, heldSays, heldTitle, newInMonth } from '../../../_shared/ebayMonth'
import { budgetFault, euro, euro0, many, oneCurrency, pct } from '../../../_parts/money/format'
import { EditNum, useLeave } from '../../../_parts/money/parts'
import { Review, type Results } from '../../../_parts/money/Review'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { call, useRead } from '../../dayparting/_data/api'
import { Table } from '../../../_parts/money/Fit'
import { NEEDS_MONEY, whole } from '../../../_shared/whole'

interface Row { id: string; name: string; marketplace: string; fundingModel: string; status: string; /** Not there: this person may not see money. */ dailyBudgetCents?: number | null; budgetCurrency: string; budgetUpdatesToday: number; metrics: { adFeesCents?: number | null; acosPct?: number | null } }
interface Rows { campaigns: Row[] }
/** eBay's own limit for one campaign in one day. */
const A_DAY = 15
// The eBay ads have their own address beside `/api/advertising/`.
const EBAY = '../ebay-ads/', iso = (d: Date) => d.toISOString().slice(0, 10), fault = (cents: number | null | undefined) => budgetFault(cents, undefined, 'eBay')
const isPool = (r: Row) => r.fundingModel === 'COST_PER_CLICK', isOver = (r: Row) => r.status === 'ENDED'

export function EbayBudgets({ where, held }: { where: Where; held: string | null }) {
  const today = new Date(), month = `${iso(today).slice(0, 8)}01`, yesterday = iso(new Date(today.getTime() - 86_400_000))
  // The curve of the month is asked for the chosen markets only, as eBay names them; every market needs no list.
  const some = where.choice.markets !== null || where.choice.places !== null, marketplaces = some ? where.places.filter((p) => p.channel.toUpperCase() === 'EBAY' && p.market).map((p) => `EBAY_${p.market === 'UK' ? 'GB' : p.market}`) : []
  const read = useRead<Rows>(`${EBAY}campaigns?preset=last30`, { every: 300_000 }), day = useRead<Rows>(`${EBAY}campaigns?startDate=${yesterday}&endDate=${yesterday}`), trend = useRead<{ currency: string | null; points: Array<{ date: string; adFeesCents: number | null }> }>(`${EBAY}trend?startDate=${month}&endDate=${iso(today)}${marketplaces.length ? `&marketplace=${marketplaces.join(',')}` : ''}`), state = useRead<{ state?: { halted?: boolean }; ceilings: Array<{ marketplace: string; currency: string; mtdCents: number; newCents?: number; capCents: number; halted?: boolean; since?: string | null }> }>(`${EBAY}automation/state`)
  const [v, setV] = useState<Record<string, number | null>>({}), [look, setLook] = useState(false)
  const has = (m: string) => where.has('ebay', ebayMarket(m)), rows = (read.data?.campaigns ?? []).filter((r) => isPool(r) && !isOver(r) && has(r.marketplace)), sent = (day.data?.campaigns ?? []).some((r) => r.metrics.adFeesCents), used = new Map((day.data?.campaigns ?? []).map((r) => [r.id, sent ? r.metrics.adFeesCents ?? null : null]))
  const changes = rows.filter((r) => r.id in v && v[r.id] !== r.dailyBudgetCents), wrong = changes.map((r) => fault(v[r.id])).find(Boolean) ?? null, left = (r: Row) => Math.max(0, A_DAY - r.budgetUpdatesToday), leave = useLeave(changes.length), limits = (state.data?.ceilings ?? []).filter((c) => has(c.marketplace)), still = heldOf(limits), stands = (r: Row) => still.some((c) => c.marketplace === r.marketplace)
  return (<>
    <Banner tone="info" title="On eBay only keyword campaigns have a budget a day">General campaigns have none: you pay a % only when something sells. eBay gives no numbers by hour, so there are no schedules. eBay allows {A_DAY} budget changes a day for one campaign.</Banner>
    <div className="ads-m-side">
      <Card title="eBay keyword campaigns" sub="Change the number. It goes to eBay when you save.">
        {!read.data ? (read.error ? <NotRead what="The eBay campaigns" onRetry={() => void read.again()} /> : <ReadingLines rows={4} label="the eBay campaigns" />)
          : !rows.length ? <EmptyState title="No keyword campaign on eBay" description="Only keyword campaigns have a budget a day." action={<Button asChild><AdsLink href="/marketing/ads/create/ebay-priority">New eBay campaign</AdsLink></Button>} />
          : <Table label="eBay keyword campaigns" density="roomy" stackOnPhone columns={['Campaign', 'Budget a day', 'Used yesterday', 'ACoS 30 d', 'Changes left today']} widths={['42%', '18%', '14%', '12%', '14%']} align={[undefined, 'right', 'right', 'right', 'right']}
              rows={rows.map((r) => { const y = used.get(r.id), now = r.dailyBudgetCents; return { id: r.id, cells: [<span key="n" className="ads-lv ads-m-wrap"><ChannelMark channel="ebay" size={15} /><span className="ads-two-line"><b><AdsLink className="ads-link" href={`/marketing/ads/ebay/campaigns/${r.id}`}>{r.name}</AdsLink></b><em>{marketName(ebayMarket(r.marketplace))}</em></span></span>, <EditNum key="b" value={r.id in v ? v[r.id]! : now ?? null} was={now ?? null} unit="€" currency={r.budgetCurrency} {...(now === undefined ? { none: '–' } : {})} held={now === undefined ? NEEDS_MONEY : held ?? (stands(r) ? `${marketName(ebayMarket(r.marketplace))} is stopped by its month limit` : null) ?? (left(r) ? null : `eBay takes ${A_DAY} changes a day, and they are used up`)} bad={r.id in v ? fault(v[r.id]) : null} label={`Budget of ${r.name}`} onChange={(x) => setV({ ...v, [r.id]: x })} />, y == null || !now ? <span key="y" title={sent || !day.data ? undefined : 'eBay has not sent the numbers of yesterday yet'}>–</span> : pct((y / now) * 100), pct(r.metrics.acosPct), `${left(r)} of ${A_DAY}`] } })} />}
        <p className="ads-sub">Rules for eBay budgets: planned. Until then you change them here.</p>
      </Card>
      <Month trend={trend.data} error={trend.error} again={() => void trend.again()} allStopped={!!state.data?.state?.halted} limits={limits} open={new Set(where.places.filter((p) => p.channel.toUpperCase() === 'EBAY' && !limits.some((l) => ebayMarket(l.marketplace) === p.market)).map((p) => p.market)).size} />
    </div>
    {changes.length > 0 && <EditModeBar message={<><b>{many(changes.length, 'budget')}</b> changed, not saved{wrong && <span className="ads-m-bad"> {wrong}</span>}</>} count={changes.length} applyLabel="Look and save…" onApply={() => { if (!wrong) setLook(true) }} onDiscard={() => setV({})} />}
    {look && <EbayReview rows={changes.map((r) => ({ r, next: v[r.id]! }))} onSent={(ok) => { setV((o) => Object.fromEntries(Object.entries(o).filter(([id]) => !ok.includes(id)))); void read.again() }} onClose={() => setLook(false)} />}
    {leave.window}
  </>)
}

function EbayReview({ rows, onSent, onClose }: { rows: ReadonlyArray<{ r: Row; next: number }>; onSent: (ok: string[]) => void; onClose: () => void }) {
  const [fixed] = useState(rows), currency = oneCurrency(fixed.map((x) => ({ currency: x.r.budgetCurrency }))), sum = (f: (x: (typeof rows)[number]) => number | null) => { const all = whole(fixed, f); return all == null ? '–' : euro(all, currency) }
  return <Review title={`Change ${many(fixed.length, 'eBay budget')}`} saveLabel={`Save ${fixed.length}`} summary={`Goes to eBay at once. Each one uses 1 of the ${A_DAY} changes of the day.`} metrics={currency ? [{ label: 'Together a day, now', value: sum((x) => (x.r.dailyBudgetCents === undefined ? null : x.r.dailyBudgetCents ?? 0)) }, { label: 'After', value: sum((x) => x.next) }] : undefined}
    changes={fixed.map(({ r, next }) => ({ id: r.id, where: r.name, what: 'Budget a day', now: euro(r.dailyBudgetCents, r.budgetCurrency), next: euro(next, r.budgetCurrency), note: `${Math.max(0, A_DAY - 1 - r.budgetUpdatesToday)} changes left today after this one` }))}
    send={async () => { const out: Results = {}; for (const { r, next } of fixed) { const a = await call<{ ok?: boolean; mode?: string }>('POST', `${EBAY}campaigns/${encodeURIComponent(r.id)}/budget`, { dailyBudgetCents: next }); out[r.id] = a.ok ? { ok: true, words: a.body?.mode === 'live' ? 'eBay has it' : 'Saved in Nexus only: eBay is in test mode' } : { ok: false, words: a.error } } onSent(Object.entries(out).filter(([, x]) => x.ok).map(([id]) => id)); return out }} onClose={onClose} />
}

/** `open`: chosen markets without a limit. Then no limit holds for the sum, and none is drawn. */
function Month({ trend, error, again, limits, open, allStopped }: { /** A person has stopped all of eBay. */ allStopped: boolean; trend: { currency: string | null; points: Array<{ date: string; adFeesCents?: number | null }> } | null; error: string | null; again: () => void; limits: ReadonlyArray<{ marketplace: string; currency: string; mtdCents?: number; newCents?: number; capCents?: number; halted?: boolean; since?: string | null }>; open: number }) {
  const now = new Date(), days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate(), today = now.getUTCDate(), done = Math.min(today, Math.max(0, ...(trend?.points ?? []).filter((p) => p.adFeesCents).map((p) => Number(p.date.slice(8)))) || today), money = trend ? trend.currency : null, cap = limits.length && !open && money && oneCurrency(limits) === money ? whole(limits, (l) => l.capCents) : null
  // The server leaves the amounts out for a person who may not see money: no curve of zeros then.
  const hidden = [...(trend?.points ?? []).map((p) => p.adFeesCents), ...limits.map((l) => l.capCents)].some((v) => v === undefined)
  const data = useMemo((): BurnDownPoint[] => {
    const by = new Map((trend?.points ?? []).map((p) => [Number(p.date.slice(8)), p.adFeesCents ?? 0])); let sum = 0
    const real = Array.from({ length: done }, (_, i) => (sum += by.get(i + 1) ?? 0)), pace = done === today && done > 1 ? real[done - 2]! / (done - 1) : (real[done - 1] ?? 0) / Math.max(1, done)
    return Array.from({ length: days }, (_, i) => ({ day: i + 1, actual: i < done ? real[i]! : null, expected: cap ? (cap / days) * (i + 1) : pace * (i + 1), forecast: i + 1 >= done ? Math.round(sum + pace * (i + 1 - done)) : null }))
  }, [trend, cap, days, done, today])
  const spent = cap ? whole(limits, (l) => l.mtdCents) : data[done - 1]?.actual ?? 0, rose = newInMonth(limits, (m) => limits.find((l) => l.marketplace === m)!.currency)
  return (
    <Card title="All eBay ads this month" sub={!trend ? 'Reading' : hidden ? `${NEEDS_MONEY}.` : !money ? 'Two kinds of money: pick one market to see the sum.' : cap ? `${euro0(spent, money)} of ${euro0(cap, money)} spent. At the limit Nexus stops in that market, the ads go on.` : `${euro0(spent, money)} spent. ${limits.length ? `${many(open, 'market has', 'markets have')} no limit, so there is none for the sum.` : 'There is no limit for this month.'}`} right={<Button size="sm" asChild><AdsLink href="/marketing/ads/budget-manager">{limits.length ? 'Change the limits' : 'Set a limit'}</AdsLink></Button>}>
      {error && !trend ? <NotRead what="The spend of this month" onRetry={again} /> : trend && money && !hidden ? <BurnDownChart data={data} capValue={cap} capLabel={cap ? `Limit ${euro0(cap, money)}` : undefined} format={(x) => euro0(x, money)} height={230} todayDay={today} />
        : trend && !hidden && limits.length ? <>
          <Table label="This month, each market" density="roomy" columns={['Market', 'Spent', 'Limit']} align={[undefined, 'right', 'right']} rows={limits.map((l) => ({ id: l.marketplace, cells: [marketName(ebayMarket(l.marketplace)), euro0(l.mtdCents!, l.currency), euro0(l.capCents!, l.currency)] }))} />
          <p className="ads-sub">At the limit Nexus stops in that market, the ads go on.{open > 0 && ` ${many(open, 'market has', 'markets have')} no limit: what it spends is in the list of campaigns of the Ad Manager.`}</p>
        </> : null}
      {rose && <p className="ads-sub">{rose}</p>}
      {heldOf(limits).length > 0 && <p className="ads-sub"><b>{heldTitle(heldMarkets(limits)!, heldOf(limits).length)}.</b> {heldSays(heldOf(limits).length, allStopped)}</p>}
    </Card>
  )
}
