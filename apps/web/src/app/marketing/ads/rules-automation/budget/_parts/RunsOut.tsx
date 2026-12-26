'use client'

/** Campaigns that run out of money: when, how often, does the campaign earn, and a budget that would last the day. The ones that earn are picked. */
import { useMemo, useState } from 'react'
import { ArrowRight, RotateCcw } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Checkbox } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { Card } from '../../../_parts/Card'
import { WAITS_SHORT, waitSaid, wayBack } from '../../../_parts/money/back'
import { knownPress, linesOfPress, newPress, type PressSaid } from '../../../_parts/money/press'
import { stopAll } from '../../../_parts/press'
import { stopAtOf, type Queued } from '../../../_parts/stopTime'
import { STOPPING, Underway } from '../../../_parts/Underway'
import { Name } from '../../../_parts/money/Fit'
import { acosOf, budgetFault, clock, euro, many, oneCurrency, pct } from '../../../_parts/money/format'
import { justMovedWords, movedCount, type JustMoved } from '../../../_parts/money/justMoved'
import { DayTrack, EditNum, resultsOf, type Line } from '../../../_parts/money/parts'
import { limitsWords } from '../../../_shared/serverWords'
import { allFailed, Review, type Results } from '../../../_parts/money/Review'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { emitAdsChange } from '../../_shared/adsBus'
import { call, type Read } from '../../dayparting/_data/api'
import { momentIn } from '../../dayparting/_model/week'
import type { Board, Camp, RunsOut as Runs } from '../_data/board'

export const RUNS_OUT = 'ads-m-empties'
export interface Dry { c: Camp; days: number; of: number; topPct: number; guessed: boolean; minute: number | null; emptySince: string | null; next: number | null; /** Somebody changed its budget in the last days. */ moved: JustMoved | null; acos: number | null; /** null: nobody can say. */ earns: boolean | null }
const isFree = (d: Dry) => !d.c.noWrite && !d.c.locked && d.next != null
export function driesOf(read: Runs | null, byId: ReadonlyMap<string, Camp>): Dry[] {
  return (read?.rows ?? []).flatMap((r): Dry[] => {
    const c = byId.get(r.campaignId), acos = c ? acosOf(c.spendCents, c.salesCents) : null
    return !c ? [] : [{ c, days: r.days, of: r.of, topPct: r.topPct, guessed: r.guessed, minute: r.minute, emptySince: r.emptySince, next: r.nextCents ?? null, moved: r.moved ?? null, acos, earns: c.salesCents === undefined ? null : acos == null ? false : c.limitAcosPct == null ? null : acos <= c.limitAcosPct }]
  }).sort((a, b) => Number(!!a.moved) - Number(!!b.moved) || Number(isFree(b)) - Number(isFree(a)) || Number(b.earns ?? false) - Number(a.earns ?? false) || b.days - a.days || (a.minute ?? 1440) - (b.minute ?? 1440))
}
/** The lines a person sees at once; only these are picked for them, never one that is out of sight or that was changed in the last days. */
const FIRST = 8
/** The money lasted until the last hour: the day ended first. */
const lasts = (d: Dry) => d.minute != null && d.minute >= 1439
export function RunsOut({ read, dries, board, hourly, where, held, onStart, onChanged }: {
  read: Read<Runs>; dries: readonly Dry[]; board: Board; /** Sales (or orders) by hour, 24 numbers; null: not read. */ hourly: { of: string; at: number[] } | null; where: string; held: string | null; onStart: () => void; onChanged: () => void
}) {
  const router = useRouter(), [flip, setFlip] = useState<Record<string, boolean>>({}), [next, setNext] = useState<Record<string, number | null>>({}), [all, setAll] = useState(false), [look, setLook] = useState(false), [refused, setRefused] = useState<Record<string, { v: number | null; words: string }>>({})
  const now = useMemo(() => { const m = new Date(board.now), h = momentIn('Europe/Rome', m).hour; return h * 60 + m.getUTCMinutes() }, [board.now]), top = Math.max(1, ...(hourly?.at ?? [0]))
  const value = (d: Dry) => (d.c.id in next ? next[d.c.id]! : d.next), first = new Set(dries.slice(0, FIRST).map((d) => d.c.id)), on = dries.filter((d) => isFree(d) && (flip[d.c.id] ?? (d.earns === true && !d.moved && first.has(d.c.id)))), changes = on.filter((d) => value(d) !== d.c.budgetCents)
  const wrong = on.map((d) => budgetFault(value(d))).find(Boolean) ?? null, currency = oneCurrency(on.map((d) => d.c)), more = wrong ? 0 : on.reduce((a, d) => a + (value(d) ?? 0) - (d.c.budgetCents ?? 0), 0), shown = all ? dries : dries.slice(0, FIRST), money = board.campaigns.some((c) => c.budgetCents !== undefined)
  const start = <Button size="sm" onClick={onStart}><RotateCcw size={13} aria-hidden /> Start values…</Button>, title = 'Campaigns that run out of money'
  if (!read.data) return read.error ? <Card id={RUNS_OUT} title={title} right={start}><NotRead what="Which campaigns run out of money" onRetry={() => void read.again()} /></Card> : <div id={RUNS_OUT}><ReadingLines rows={4} label="which campaigns run out of money" /></div>
  if (!dries.length) return <Card id={RUNS_OUT} title={title} right={start} sub={read.data.usable ? `In ${where} none ran out in the last ${read.data.days} days.` : `Nexus has no full day of numbers for ${where} yet, so it cannot say.`} />
  return (
    <Card id={RUNS_OUT} title={title} right={start} sub={`When the money of the day is gone, the ads stop until midnight. Last ${read.data.days} days${read.data.usable < read.data.days ? `, ${read.data.usable} of them with numbers` : ''}. ${movedCount(dries.filter((d) => d.moved).length)}`.trim()}>
      {read.error && <Banner tone="warning" title="These days are older" action={<Button size="sm" onClick={() => void read.again()}>Try again</Button>}>Newer ones could not be read.</Banner>}
      <ul className="ads-m-empty">
        <li className="head" aria-hidden><span /><span>Campaign</span><span className="hours">{hourly && <><em>Your {hourly.of} by hour</em><span className="sales">{hourly.at.map((v, h) => <i key={h} style={{ height: `${Math.round((v / top) * 34)}px` }} />)}</span></>}<span className="ax"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></span></span><span>Empty at</span><span className="ads-m-num2 r">Budget a day</span></li>
        {shown.map((d) => {
          const { c } = d, held1 = c.noWrite?.why ?? (c.locked ? 'You locked its budget' : null), yes = on.includes(d), limit = c.limitAcosPct != null ? `, limit ${pct(c.limitAcosPct)}` : ''
          return (
            <li key={c.id}><Checkbox checked={yes} disabled={!!held1 || d.next == null} aria-label={`Raise ${c.name}${held1 ? `: ${held1}` : ''}`} title={held1 ?? undefined} onChange={(e) => setFlip({ ...flip, [c.id]: e.target.checked })} />
              <span className="ads-two-line nm"><b><Name full={c.name} href={`/marketing/ads/campaigns/${c.id}`} /></b><em>{d.moved ? justMovedWords(d.moved, c.currency, new Date(board.now)) : d.earns === true ? `Earns: ACoS ${pct(d.acos)}${limit}` : d.earns === false ? <span className="ads-warn">{d.acos == null ? 'No sale in 30 days' : `Loses money: ACoS ${pct(d.acos)}${limit}`}</span> : d.acos != null ? `ACoS ${pct(d.acos)}. Its limit is not known` : `${many(c.orders, 'order')} in 30 days`}</em></span>
              <span className="trk"><DayTrack at={lasts(d) ? null : d.minute} now={now} /></span>
              <span className="when"><b>{d.minute == null ? 'Not known' : lasts(d) ? 'Midnight' : clock(d.minute)}</b><em title={`The highest day used ${d.topPct}% of the budget. More than 100% is normal: Amazon lets a day go over, and evens it out over the month.${d.guessed ? ' ≈ = Nexus does not know the old budget of this campaign, so it counts with the budget of today.' : ''}`}>{d.guessed ? '≈ ' : ''}{d.days} of {d.of} days, top {d.topPct}%</em></span>
              <span className="money">{euro(c.budgetCents, c.currency)}{d.next != null && <><ArrowRight size={12} aria-label="to" /><EditNum value={value(d)} unit="€" w={74} currency={c.currency} held={held1} bad={(yes ? budgetFault(value(d)) : null) ?? (refused[c.id] && refused[c.id]!.v === value(d) ? refused[c.id]!.words : null)} label={`New budget of ${c.name}`} onChange={(v) => setNext({ ...next, [c.id]: v })} /></>}</span></li>
          )
        })}
      </ul>
      {dries.length > FIRST && <div><Button size="sm" variant="link" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${dries.length}`}</Button></div>}
      {money && <div className="ads-m-foot"><span className="ads-sub">{on.length ? `${many(on.length, 'campaign')} picked${Object.keys(flip).length ? '' : ', because they earn'}. ` : 'Pick the campaigns that earn. '}{wrong ? <span className="ads-m-bad">{wrong}.</span> : on.length > 0 && currency && <>At most <b>{euro(more, currency)} more a day</b>.</>}</span><span className="ads-grow" />
        <Button size="sm" onClick={() => router.push(`/marketing/ads/rules-automation/budget/new-schedule${on.length ? `?campaigns=${on.map((d) => d.c.id).join(',')}` : ''}`)}>Give more only in good hours…</Button>
        <Button size="sm" variant="tonal" heldReason={held ?? wrong ?? (changes.length ? null : on.length ? 'These are the budgets they have' : 'Pick a campaign first')} onClick={() => setLook(true)}>Raise {on.length === 1 ? '1 budget' : `${on.length} budgets`}…</Button></div>}
      {look && <SetBudgets title={(n) => `Raise ${many(n, 'budget')}`} save={(n) => `Raise ${many(n, 'budget')}`} rows={changes.map((d) => ({ c: d.c, next: value(d)!, note: d.minute == null ? undefined : `Empty at ${lasts(d) ? 'midnight' : clock(d.minute)} on ${d.days} of ${d.of} days` }))} onClose={() => setLook(false)} onChanged={(r) => {
        // What was refused stays in its field, with the reason; the rest starts again.
        const no = changes.filter((d) => r[d.c.id] && !r[d.c.id]!.ok)
        setRefused(Object.fromEntries(no.map((d) => [d.c.id, { v: value(d), words: r[d.c.id]!.words }]))); setNext(Object.fromEntries(no.map((d) => [d.c.id, value(d)]))); setFlip(Object.fromEntries(no.map((d) => [d.c.id, true]))); onChanged()
      }} />}
    </Card>
  )
}

/** New day budgets for some campaigns, looked at first: every line passes the same checks as one typed on the campaign's own page. */
export function SetBudgets({ title, save, rows, reason, onClose, onChanged }: { title: (n: number) => string; save: (n: number) => string; rows: ReadonlyArray<{ c: Camp; next: number; note?: string }>; reason?: string; onClose: () => void; onChanged: (r: Results) => void }) {
  const [over, setOver] = useState<Line[] | null>(null), [last, setLast] = useState<Line[]>([]), [ways, setWays] = useState<Record<string, Line>>({}), [gone, setGone] = useState<Queued[]>([]), [stopping, setStopping] = useState(false), [fixed] = useState(rows)
  const now = over ? fixed.filter((r) => over.some((l) => l.id === r.c.id)) : fixed, currency = oneCurrency(now.map((r) => r.c)), sum = (f: (r: (typeof rows)[number]) => number) => now.reduce((a, r) => a + f(r), 0), asking = last.filter((l) => l.asks?.length)
  const send = async (): Promise<Results> => {
    const r = await call<PressSaid & { lines: Line[] }>('POST', 'money-pages/set-budgets', { ...newPress(), changes: now.map((x) => ({ id: x.c.id, budget: x.next / 100, saw: (x.c.budgetCents ?? 0) / 100 })), ...(reason ? { reason } : {}), ...(over ? { confirmOwnLimits: true } : {}) })
    emitAdsChange('ads.schedule.changed')
    const got = linesOfPress(r.body), known = knownPress(r.body), ids = now.map((x) => x.c.id)
    // They can be stopped while the ones over a limit are looked at.
    if (!over) setGone((got ?? []).flatMap((l) => { const stopAt = l.ok && !l.same && l.pressId ? stopAtOf(l.stopUntil) : undefined; return stopAt ? [{ queueId: l.queueId ?? l.id, pressId: l.pressId!, stopAt }] : [] }))
    setLast(over ? [] : got ?? []); setWays(Object.fromEntries((got ?? []).filter((l) => l.ok && !l.same).map((l) => [l.id, l])))
    return got ? resultsOf(got, `Goes in ${waitSaid(got)}`) : known ? Object.fromEntries(ids.map((id) => [id, known])) : allFailed(ids, r.error)
  }
  return (
    <Review key={over ? 'over' : 'first'} title={over ? `${many(now.length, 'budget')} over your own limits` : title(now.length)} saveLabel={over ? `Send ${now.length === 1 ? 'it' : 'them'} all the same` : save(now.length)}
      summary={`${WAITS_SHORT}, so you can stop it. Then you can take it back for 7 days, in the change log.`} backLabel="Stop" metrics={currency ? [{ label: 'Together a day, now', value: euro(sum((r) => r.c.budgetCents ?? 0), currency) }, { label: 'After', value: euro(sum((r) => r.next), currency) }] : undefined}
      changes={now.map((r) => ({ id: r.c.id, where: r.c.name, what: 'Budget a day', now: euro(r.c.budgetCents, r.c.currency), next: euro(r.next, r.c.currency), note: over ? limitsWords(over.find((l) => l.id === r.c.id)?.asks ?? [], { currency: r.c.currency }) : r.note, raise: !!over }))} ackLabel={over ? 'I understand: these go over the limits I set.' : undefined}
      doneActions={asking.length ? <Button onClick={() => { setOver(asking); setLast([]) }}>Look at {many(asking.length, 'budget')} over your limits…</Button> : undefined}
      lead={over && gone.length ? <Underway n={gone.length} queued={gone} onStop={async () => { const no = [...(await stopAll(gone)).values()].find((x) => !x.ok); emitAdsChange('ads.schedule.changed'); return no?.words ?? null }} onBusy={setStopping} /> : undefined} leadHeld={stopping ? STOPPING : null}
      send={send} back={Object.keys(ways).length ? () => wayBack(ways, 'ads.schedule.changed') : null} onSent={onChanged} onClose={() => { if (!stopping) onClose() }} />
  )
}
