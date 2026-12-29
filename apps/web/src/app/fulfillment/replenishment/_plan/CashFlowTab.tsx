'use client'

/**
 * Plan › Cash flow (boards R12 desktop, R12P phone; states R11b).
 *
 *   Cash on hand   typed by a person (Nexus does not read the bank), saved for the whole business; horizon 4/8/13/26
 *   Tiles          Cash on hand · Money out · N weeks · Money in · estimate · Lowest balance · End balance
 *   Chart          money OUT per week, stacked (open POs · planned orders · work orders), all above the line; press a
 *                  week to see its payments; under it the week in words and the "Lowest point" meter against the
 *                  20 % floor
 *   Payments       the picked week's payments (open PO, planned, work order), overdue first
 *   Weeks          one row per week: open POs · planned · work orders · money in · balance at week end · state
 *   Open-to-buy    a buying budget for each month: ordered, on drafts, planned, left (OpenToBuyCard)
 *   If …           a what-if beside today's plan (`if=<scenario>` in the address): the chart shows both, every number that differs stands as
 *                  "today → if"; one press takes it off. It is counted on the server each time; nothing is saved
 *   Phone (R12P)   cash on hand, two tiles, the chart, the lowest point, one card per week (tap → its payments),
 *                  "Open What-if" at the end
 *
 * States: read failed = one empty state with Try again (never "no money out") · refresh failed · cash on hand not set
 * ("Type your cash on hand": the money out still shows) · 409 (someone saved a different cash on hand first: the person's
 * number stays in the field) · no permission (Save held with the reason).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Info, Lock, Search } from 'lucide-react'
import { DayBars } from '@/design-system/charts/day-bars'
import { Banner, Card, EmptyState, MetricStrip, PerformanceGraph, SummaryTable, useToast } from '@/design-system/components'
import { LimitMeter } from '@/design-system/components/LimitMeter'
import { GridCard, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, Pill, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { PLAN_API, type PlanContext } from './PlanClient'
import { CashIfCard } from './CashIfCard'
import { OpenToBuyCard } from './OpenToBuyCard'
import { PlanFooter } from './PlanFooter'
import {
  BAR_KEYS, DEFAULT_HORIZON, HORIZONS, KIND_WORDS, STATE_TONE, STATE_WORDS, WEEK_KIND_WORDS, barDays, cashConflict, cashText, cashTiles,
  cashHidden, filterWeeks, ifPoints, ifRows, ifWords, isProjection, lowestPoint, lowestWords, pair, pairOrDash, parseCash, paymentPairs, payments, phonePaymentsLine, weekLine, weekRows, weeksCsv,
  type CashProjection, type Horizon, type IfView, type WeekKind, type WeekRow,
} from './cashFlowModel'
import { answerError, dayWords, euros, plural, readFailedWords, weekWords } from './planWords'
import type { Scenario } from './whatIfModel'
import { poHref } from '../_orders/ordersParams'
import s from './plan.module.css'

const INVALIDATES: InvalidationType[] = ['po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received', 'inbound.received']
const PAGE_SIZE = 50
const LIMIT_LABELS = {
  verdicts: { pass: 'Above the floor', fail: 'Below the floor', belowDetection: '', inconclusive: '', notMeasured: 'Not set', noLimit: 'No floor' },
  minimum: (l: string) => `floor 20 % · ${l}`,
}

export interface CashFlowTabProps {
  ctx: PlanContext
  enabled: boolean
  /** What can stand beside today's plan. */
  scenarios: Scenario[] | null
  onOpenWhatIf: () => void
}

export function CashFlowTab({ ctx, enabled, scenarios, onOpenWhatIf }: CashFlowTabProps) {
  const { toast } = useToast()
  const [horizon, setHorizon] = useState<Horizon>(DEFAULT_HORIZON)
  const read = usePolledList<CashProjection>({
    url: enabled ? `${PLAN_API}/cash-flow/projection?horizonWeeks=${horizon}${ctx.ifId ? `&scenarioId=${encodeURIComponent(ctx.ifId)}` : ''}` : null, intervalMs: 60_000, invalidationTypes: INVALIDATES,
  })
  const projection = isProjection(read.data) ? read.data : null
  const rows = useMemo(() => (projection ? weekRows(projection) : []), [projection])
  // ── "If …": only the one the address names, never the one of the answer before ──
  const whatIf = ctx.ifId && projection?.scenario?.id === ctx.ifId ? projection.scenario : null
  const other = useMemo(() => (whatIf && projection ? ifRows(projection) : null), [whatIf, projection])
  const otherOf = useMemo(() => new Map((other ?? []).map(r => [r.id, r])), [other])
  const ifGone = !!ctx.ifId && !!projection && projection.scenario === null
  const [ifView, setIfView] = useState<IfView>('out')
  const [picked, setPicked] = useState<string | null>(null)
  const week = rows.find(r => r.id === picked) ?? rows[0] ?? null

  // ── Cash on hand: the field, its start value (for the save guard), save ──
  const [typed, setTyped] = useState('')
  const startRef = useRef<number | null | undefined>(undefined)
  const dirty = useRef(false)
  /** The amount another person saved, read by the save guard (409). */
  const theirs = useRef<number | null>(null)
  useEffect(() => {
    if (!projection) return
    // The field follows the stored amount until the person types; after a 409 only the start value moves (their number
    // stays in the field until they save again).
    if (startRef.current === undefined || !dirty.current) startRef.current = projection.cashOnHandCents
    if (!dirty.current) setTyped(cashText(projection.cashOnHandCents))
  }, [projection])
  const parsed = parseCash(typed)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const save = useCallback(async () => {
    if (!ctx.canRun || saving || parsed.error) return
    setSaving(true)
    setSaveError(null)
    try {
      // The server keeps no version of cash on hand yet: read it again first, so a save made meanwhile is never
      // overwritten without the person seeing it (the 409 banner of R11b).
      const now = await fetch(`${getBackendUrl()}${PLAN_API}/cash-flow/projection?horizonWeeks=4`)
      const nowBody = (await now.json().catch(() => null)) as CashProjection | null
      if (now.ok && isProjection(nowBody)) {
        const sentence = cashConflict(startRef.current ?? null, nowBody.cashOnHandCents, parsed.cents)
        if (sentence) { theirs.current = nowBody.cashOnHandCents; setConflict(sentence); return }
      }
      const res = await fetch(`${getBackendUrl()}${PLAN_API}/cash-flow/cash-on-hand`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cashOnHandCents: parsed.cents }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) { setSaveError(answerError(body, res.status)); return }
      dirty.current = false
      startRef.current = parsed.cents
      toast(parsed.cents == null ? 'Cash on hand cleared for the whole business.' : `Cash on hand saved: ${euros(parsed.cents)} for the whole business.`, 'success')
      read.refetch()
    } catch {
      setSaveError('Not sure if it was saved: Nexus did not answer. Press Save again.')
    } finally {
      setSaving(false)
    }
  }, [ctx.canRun, saving, parsed.error, parsed.cents, toast, read])

  const reloadAfterConflict = useCallback(() => {
    setConflict(null)
    // The person's number stays in the field; the start value becomes what is stored now, so the next Save goes through.
    startRef.current = theirs.current
    dirty.current = true
    read.refetch()
  }, [read])

  // ── The week table: search, kind, page ──
  const [q, setQ] = useState('')
  const [kinds, setKinds] = useState<WeekKind[]>([])
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const shownWeeks = useMemo(() => { const hit = new Set([...filterWeeks(rows, q, kinds), ...filterWeeks(other ?? [], q, kinds)].map(r => r.id)); return rows.filter(r => hit.has(r.id)) }, [rows, other, q, kinds])
  useEffect(() => { setOffset(0) }, [q, kinds, horizon])

  const [tick, setTick] = useState(0)
  const head = { updatedAt: read.lastFetchedAt, failed: !!read.error, reading: read.loading, onRefresh: () => { read.refetch(); setTick(n => n + 1) } }
  const held = ctx.heldReason ?? (saving ? 'Saving…' : parsed.error)
  const noCash = projection != null && projection.cashOnHandCents == null
  const lp = projection ? lowestPoint(rows, projection.cashOnHandCents) : null
  const tiles = projection ? cashTiles(projection, rows, horizon) : []
  const ifTiles = projection && other ? cashTiles(projection, other, horizon) : []
  const metric = (id: string) => {
    const t = tiles.find(x => x.id === id)!, i = ifTiles.find(x => x.id === id)
    return { label: t.label, value: t.value, hint: i && i.value !== t.value ? `If …: ${i.value}` : t.hint, ...(t.state && t.state !== 'ok' ? { accent: t.state === 'below-zero' ? 'var(--nds-danger)' : 'var(--nds-warning)' } : {}) }
  }

  const horizonPick = (
    <SegmentedControl
      ariaLabel="Weeks ahead"
      size="sm"
      value={String(horizon)}
      onChange={v => setHorizon(Number(v) as Horizon)}
      options={HORIZONS.map(h => ({ value: String(h), label: String(h) }))}
    />
  )

  const cashField = (
    <div className={s.cashField}>
      <Input
        ref={inputRef}
        fieldClassName={ctx.narrow ? undefined : s.cashInput}
        touch={ctx.narrow}
        inputMode="numeric"
        prefix="€"
        aria-label="Cash on hand in euros"
        placeholder="60,000"
        value={typed}
        onChange={e => { dirty.current = true; setTyped(e.target.value) }}
        onKeyDown={e => { if (e.key === 'Enter') void save() }}
      />
      <Button touch={ctx.narrow} heldReason={held} onClick={() => void save()}>Save</Button>
    </div>
  )
  const cashCard = (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cashRow}>
          <div>
            <h3 className={s.cardTitle}>Cash on hand</h3>
            {!ctx.narrow && <p className={s.muted}>Typed by you; Nexus does not read the bank. Saved for the whole business.</p>}
          </div>
          {!ctx.narrow && horizonPick}
        </div>
        {cashField}
        {(parsed.error || saveError) && <p className={s.bad} role="alert">{parsed.error ?? saveError}</p>}
        {ctx.narrow && horizonPick}
      </div>
    </Card>
  )

  const ifName = whatIf ? `If ${whatIf.name}` : ''
  const ifView2 = noCash ? 'out' : ifView
  const ifSide = (key: 'today' | 'whatIf', label: string, color: string) => ({ key, label, color, axis: 'left' as const, shape: ifView2 === 'out' ? 'bar' as const : 'line' as const, format: (n: number) => euros(n * 100) })
  const bars = projection && other ? (
    <PerformanceGraph
      data={ifPoints(rows, other, ifView2)}
      xKey="week"
      height={ctx.narrow ? 180 : 210}
      left={ifSide('today', "Today's plan", 'var(--nds-viz-cat-1)')}
      right={ifSide('whatIf', ifName, 'var(--nds-viz-cat-2)')}
    />
  ) : projection ? (
    <DayBars
      label={`Money out per week, ${euros(rows.reduce((a, r) => a + r.outCents, 0))} over ${horizon} weeks`}
      days={barDays(rows)}
      keys={BAR_KEYS}
      start={rows[0] ? weekWords(rows[0].weekStart) : undefined}
      end={rows.length ? weekWords(rows[rows.length - 1].weekStart) : undefined}
      onPick={id => setPicked(id)}
      active={week?.id ?? null}
      height={ctx.narrow ? 110 : 150}
    />
  ) : null

  const lowest = !projection ? null : noCash ? (
    <EmptyState
      icon={<Info size={20} aria-hidden />}
      title="Type your cash on hand"
      description="Without it the balance line cannot be drawn. Money out per week still shows."
      action={<Button variant="primary" touch={ctx.narrow} heldReason={ctx.heldReason} onClick={() => inputRef.current?.focus()}>Set cash on hand</Button>}
    />
  ) : lp ? (
    <div className={s.lowest}>
      <p className={s.lowestTitle}>Lowest point</p>
      <LimitMeter
        value={Math.round(lp.balanceCents / 100)}
        limit={Math.round(lp.floorCents / 100)}
        rule="atLeast"
        format={n => euros(n * 100)}
        labels={LIMIT_LABELS}
      />
      <p className={s.chartLine}>{lowestWords(lp)}</p>
      {other && <p className={s.chartLine}><strong>{ifName}:</strong> {lowestWords(lowestPoint(other, projection.cashOnHandCents)!)}</p>}
    </div>
  ) : null

  const payList = week ? payments(week) : []
  const paymentsTable = week && (
    other ? <PaymentsBeside week={week} other={otherOf.get(week.id)} /> : payList.length ? (
      <SummaryTable
        label={`Payments in the week of ${dayWords(week.weekStart)}`}
        density="roomy"
        stackOnPhone
        columns={['What', 'Kind', 'Pay on', 'Amount']}
        align={[undefined, undefined, undefined, 'right']}
        widths={['46%', '18%', '18%', undefined]}
        rows={payList.map(p => ({
          id: p.id,
          cells: [
            <span key="w" className={s.cellStack}>
              {p.poNumber && p.refId
                ? <span><Link href={poHref(p.refId)}>{p.poNumber}</Link>{p.what.slice(p.poNumber.length)}</span>
                : <span>{p.what}</span>}
              {p.sub && <span className={s.cellSub}>{p.sub}</span>}
            </span>,
            <Tag key="k" tone={p.kind === 'PO_DUE' ? 'info' : 'neutral'}>{KIND_WORDS[p.kind]}</Tag>,
            p.payOn === 'Overdue' ? <span key="o" className={s.bad}>Overdue</span> : p.payOn,
            euros(p.cents),
          ],
        }))}
      />
    ) : <p className={s.muted}>Nothing to pay this week.</p>
  )

  const banners = (
    <>
      {projection && read.error && <RefreshFailedBanner thing="the cash flow" error={readFailedWords(read.error)} at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={reloadAfterConflict} reading={read.loading} />}
      {!ctx.canRun && <Banner tone="info" title="You can look, not change">Your role can read plans and cash flow. Saving cash on hand needs the &quot;Run replenishment&quot; permission.</Banner>}
    </>
  )

  if (!projection) {
    return ctx.frame(head, (
      <>
        {banners}
        {read.error
          ? <ReadError thing="the cash flow" error={`${readFailedWords(read.error)} Your filters are kept.`} shown={false} onRetry={read.refetch} reading={read.loading} />
          : <div className={s.skeleton} aria-busy="true" aria-label="Reading the cash flow">{[0, 1, 2, 3].map(i => <Skeleton key={i} height={40} />)}</div>}
      </>
    ))
  }

  if (cashHidden(projection)) return ctx.frame(head, <>{banners}<EmptyState icon={<Lock size={20} aria-hidden />} title="Cash flow is hidden" description="It shows what you pay and what is left. Ask an owner for the right to see money." /></>)

  // Any scenario can stand beside today's plan, also without a way over What-if.
  const ifCard = scenarios?.length || ctx.ifId ? (
    <CashIfCard
      scenarios={scenarios}
      ifId={ctx.ifId}
      name={whatIf?.name ?? null}
      words={whatIf && other ? ifWords(whatIf, rows, other, projection.cashOnHandCents, ctx.narrow) : ifGone ? `${projection.scenarioWhy ? `It cannot be counted: ${projection.scenarioWhy}. Change it in What-if.` : 'This what-if is not there any more: somebody deleted it.'} You see today's plan.` : null}
      narrow={ctx.narrow}
      view={ifView}
      canBalance={!noCash}
      onView={setIfView}
      onPick={ctx.onCashFlow}
    />
  ) : null
  const openToBuy = <OpenToBuyCard ctx={ctx} tick={tick} />

  // ── Phone (R12P) ──
  if (ctx.narrow) {
    return ctx.frame(head, (
      <>
        {banners}
        {cashCard}
        <MetricStrip size="sm" metrics={[metric('lowest'), { ...metric('out'), label: `Money out · ${horizon} w`, ...(other ? {} : { hint: undefined }) }]} />
        {ifCard}
        <Card padded>
          <div className={s.cardBody}>
            <h3 className={s.cardTitle}>{other && ifView2 === 'balance' ? 'Balance at the end of each week' : 'Money out per week'}</h3>
            <div className={s.chartBox}>{bars}</div>
            {week && <p className={s.chartLine}>{weekLine(week)}</p>}
          </div>
        </Card>
        {lowest}
        <div className={s.weekCards}>
          {rows.map(r => {
            const line = phonePaymentsLine(r)
            const open = week?.id === r.id && picked != null
            return (
              <Card key={r.id} padded onClick={() => setPicked(open ? null : r.id)} pressed={open} pressLabel={`Week of ${dayWords(r.weekStart)}: ${open ? 'hide' : 'show'} its payments`}>
                <span className={s.weekCardHead}>
                  <span>Week of {dayWords(r.weekStart)}</span>
                  {r.state && <Pill tone={STATE_TONE[r.state]}>{STATE_WORDS[r.state]}</Pill>}
                </span>
                <p className={s.weekCardLine}>Out {pair(r.outCents, otherOf.get(r.id)?.outCents)} · in {pair(r.inCents, otherOf.get(r.id)?.inCents)}{r.balanceCents != null ? ` · balance ${pair(r.balanceCents, otherOf.get(r.id)?.balanceCents)}` : ''}</p>
                {line && !open && <p className={`${s.weekCardLine} ${s.cellSub}`}>{line}</p>}
                {open && paymentsTable}
              </Card>
            )
          })}
        </div>
        <p className={s.muted}><Info size={13} aria-hidden /> Tap a week for its payments.</p>
        {openToBuy}
        <Button touch block onClick={onOpenWhatIf}>Open What-if</Button>
      </>
    ))
  }

  // ── Desktop (R12) ──
  const columns: Column<WeekRow>[] = [
    { key: 'week', label: 'Week of', render: r => weekWords(r.weekStart) },
    { key: 'open', label: 'Open POs', numeric: true, render: r => pairOrDash(r.openPoCents, otherOf.get(r.id)?.openPoCents) },
    { key: 'planned', label: 'Planned orders', numeric: true, render: r => pairOrDash(r.plannedCents, otherOf.get(r.id)?.plannedCents) },
    { key: 'wo', label: 'Work orders', numeric: true, render: r => pairOrDash(r.workOrderCents, otherOf.get(r.id)?.workOrderCents) },
    { key: 'in', label: 'Money in', numeric: true, render: r => pair(r.inCents, otherOf.get(r.id)?.inCents) },
    { key: 'balance', label: 'Balance at week end', numeric: true, render: r => (r.balanceCents == null ? '—' : <strong>{pair(r.balanceCents, otherOf.get(r.id)?.balanceCents)}</strong>) },
    { key: 'state', label: 'State', render: r => { const i = otherOf.get(r.id)?.state; return r.state ? <span className={s.actions}><Pill tone={STATE_TONE[r.state]}>{STATE_WORDS[r.state]}</Pill>{i && i !== r.state && <>→ <Pill tone={STATE_TONE[i]}>{STATE_WORDS[i]}</Pill></>}</span> : '—' } },
  ]
  const pageRows = shownWeeks.slice(offset, offset + pageSize)

  return ctx.frame(head, (
    <>
      {banners}
      {ifCard}
      {cashCard}
      <MetricStrip size="sm" metrics={['cash', 'out', 'in', 'lowest', 'end'].map(metric)} />
      <div className={s.twoCol}>
        <Card padded>
          <div className={s.cardBody}>
            <div>
              <h3 className={s.cardTitle}>Money out per week, and the balance</h3>
              <p className={s.muted}>{other ? 'Press a week in the table below to see its payments.' : 'Bars: what we pay that week. Press a week to see its payments.'}</p>
            </div>
            <div className={s.chartBox}>{bars}</div>
            {week && <p className={s.chartLine}>{weekLine(week)}</p>}
            {lowest}
          </div>
        </Card>
        <Card padded>
          <div className={s.cardBody}>
            <div>
              <h3 className={s.cardTitle}>{week ? `Payments in the week of ${dayWords(week.weekStart)}` : 'Payments'}</h3>
              {week?.overdueCents ? <p className={s.muted}>Overdue payments count in this week ({euros(week.overdueCents)}).</p> : <p className={s.muted}>Overdue payments count in this week.</p>}
            </div>
            {paymentsTable}
          </div>
        </Card>
      </div>

      <GridCard
        toolbar={(
          <GridToolbar
            count={`${plural(horizon, 'week', 'weeks')} from ${rows[0] ? weekWords(rows[0].weekStart) : '—'}`}
            right={<Button size="sm" heldReason={shownWeeks.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-cash-flow', { filtered: !!(q || kinds.length) }), weeksCsv(shownWeeks, whatIf ? { name: whatIf.name, byWeek: otherOf } : null))}>Export CSV</Button>}
          >
            <span className={s.toolbarSearch}>
              <Input size="sm" type="search" aria-label="Search a PO or SKU" placeholder="Search a PO or SKU" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={e => setQ(e.target.value)} />
            </span>
            <FilterBar
              layout="chips"
              dimensions={[{
                key: 'kind', label: 'Kind', kind: 'multiselect', allLabel: 'Every kind', value: kinds,
                options: (Object.keys(WEEK_KIND_WORDS) as WeekKind[]).map(k => ({ value: k, label: WEEK_KIND_WORDS[k] })),
                onChange: next => setKinds(next as WeekKind[]),
              }]}
              onClear={q || kinds.length ? () => { setQ(''); setKinds([]) } : undefined}
              activeCount={(q ? 1 : 0) + kinds.length}
            />
          </GridToolbar>
        )}
        footer={<PlanFooter offset={offset} pageSize={pageSize} total={shownWeeks.length} noun="weeks" note="horizon 4–26 weeks (weekly only)" onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />}
      >
        {shownWeeks.length ? (
          <DataGrid<WeekRow>
            ariaLabel="Cash flow per week"
            size="md"
            columns={columns}
            rows={pageRows}
            rowKey={r => r.id}
            rowProps={r => ({ onClick: () => setPicked(r.id), 'aria-selected': week?.id === r.id })}
          />
        ) : (
          <EmptyState title="No week matches" description="Clear the search or the kind to see every week." action={<Button size="sm" onClick={() => { setQ(''); setKinds([]) }}>Clear filters</Button>} />
        )}
      </GridCard>
      {openToBuy}
    </>
  ))
}

/** The payments of a week with a what-if on: today's plan and "if" side by side. */
function PaymentsBeside({ week, other }: { week: WeekRow; other: WeekRow | undefined }) {
  const pairs = paymentPairs(week, other)
  if (!pairs.length) return <p className={s.muted}>Nothing to pay this week.</p>
  return (
    <SummaryTable
      label={`Payments in the week of ${dayWords(week.weekStart)}, today's plan and if`}
      density="roomy"
      stackOnPhone
      columns={['What', 'Kind', 'Today', 'If']}
      align={[undefined, undefined, 'right', 'right']}
      widths={['44%', '20%', '18%', undefined]}
      rows={pairs.map(({ id, payment: p, todayCents, ifCents }) => ({
        id,
        cells: [
          <span key="w" className={s.cellStack}>
            {p.poNumber && p.refId ? <span><Link href={poHref(p.refId)}>{p.poNumber}</Link>{p.what.slice(p.poNumber.length)}</span> : <span>{p.what}</span>}
            <span className={s.cellSub}>{p.payOn === 'Overdue' ? 'Overdue' : `Pay on ${p.payOn}`}</span>
          </span>,
          <Tag key="k" tone={p.kind === 'PO_DUE' ? 'info' : 'neutral'}>{KIND_WORDS[p.kind]}</Tag>,
          todayCents === null ? '—' : euros(todayCents),
          ifCents === todayCents ? euros(ifCents!) : <strong key="i">{ifCents === null ? '—' : euros(ifCents)}</strong>,
        ],
      }))}
    />
  )
}
