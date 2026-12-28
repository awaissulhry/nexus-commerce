'use client'

/**
 * ISR v2 RE-3 — Overview (board R04; phone R16Window): the decision (one NextStepHero, tone by severity), the event line,
 * the M card "Supply status" (FBA v3 X10, `SupplyStatusCard`),
 * why this quantity (the DS Waterfall: the server's own steps, parts sum to the suggestion) + Show the maths, the runway
 * (stock now vs with this PO; the PO lands on day = lead time), stock by place (Amazon read only) and what is on the way.
 * A phone draws the runway first, then the why (R16Window).
 */
import { useRef, type ReactNode } from 'react'
import { AlertTriangle, CalendarDays } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Disclosure, SummaryTable } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { RunwayChart, runwayView } from '@/design-system/charts/runway'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Button } from '@/design-system/primitives'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import {
  atRiskWords, eventLine, foreignWords, heroOf, onTheWayRows, runwayBands, runwayDayWords, shortDay, suggestedOf, stockRows, unitEuros, whyInputOf, whySteps,
  type DraftOutcome, type WindowRow,
} from './skuWindowModel'
import type { DetailBody } from './windowTypes'
import { PO_PAGE } from '../_orders/ordersParams'
import styles from './skuWindow.module.css'

export interface OverviewTabProps {
  row: WindowRow
  detail: DetailBody | null
  narrow: boolean
  /** The footer's quantity (the runway draws this PO). */
  qty: number
  casePack: number | null
  moq: number | null
  /** A draft just made: the hero says so. */
  outcome: Extract<DraftOutcome, { kind: 'made' }> | null
  /** X10: the M card "Supply status", under the event line. */
  supply?: ReactNode
  /** X10: the SKU's supply status, so the hero never says "covered" over an Out. */
  supplyStatus?: SupplyStatus | null
}

const DAY = 86_400_000
const whole = (n: number) => String(Math.round(n))
const n = (v: unknown): number | null => {
  const x = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof x === 'number' && Number.isFinite(x) ? x : null
}

export function OverviewTab({ row, detail, narrow, qty, casePack, moq, outcome, supply, supplyStatus }: OverviewTabProps) {
  const whyRef = useRef<HTMLHeadingElement>(null)
  const now = Date.now()
  const rec = detail?.recommendation ?? null
  const suggested = suggestedOf(row)

  const hero = outcome
    ? <NextStepHero tone="success" icon="ok" title={outcome.title} description={outcome.desc} />
    : (() => {
      const h = heroOf(row, { now, storedAt: rec?.generatedAt ?? null, supply: supplyStatus })
      const why = row.needsReorder && suggested > 0
        ? <Button onClick={() => { whyRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); whyRef.current?.focus() }} touch={narrow}>Why {suggested}?</Button>
        : undefined
      return <NextStepHero tone={h.tone} icon={h.tone === 'success' ? 'ok' : 'alert'} title={h.title} description={h.desc} action={why} />
    })()
  const event = eventLine(row.prepEvent ?? null)

  // ── why ──
  const steps = whySteps(whyInputOf(row, { suggested, casePack, moq }))
  const why = (
    <section className={styles.sec} aria-labelledby="sw-why">
      <h3 className={styles.h3} id="sw-why" ref={whyRef} tabIndex={-1}>Why {suggested}</h3>
      <Waterfall label={`Why ${suggested}`} format={whole} good="none"
        steps={steps.map((s) => ({ id: s.id, kind: s.kind, label: s.label, amount: s.amount, tone: s.tone }))} />
      <Disclosure summary="Show the maths"><Maths row={row} detail={detail} /></Disclosure>
    </section>
  )

  // ── runway ──
  const onHand = Math.max(0, row.totalAvailable ?? row.currentStock ?? 0)
  const inbound = [
    ...(row.openPurchaseOrders ?? []).filter((p) => p.countsAsSupply !== false && p.expectedAt),
    ...(detail?.atp?.openShipments ?? row.openShipments ?? []).filter((s) => s.countsAsSupply !== false && s.expectedAt),
  ].map((x) => ({ day: Math.max(0, Math.round((Date.parse(x.expectedAt as string) - now) / DAY)), units: x.remainingUnits }))
    .filter((x) => Number.isFinite(x.day) && x.units > 0)
  const lead = Math.max(0, row.leadTimeDays)
  const risk = atRiskWords(row)
  const speed = Math.max(0, row.velocity)
  const send = qty > 0 ? { units: qty, arriveDay: lead } : null
  const horizon = runwayView({ speed, onHand, inbound, send, targetDays: lead }).horizon
  const runway = (
    <section className={styles.sec} aria-labelledby="sw-runway">
      <h3 className={styles.h3} id="sw-runway">Runway · units in stock by day</h3>
      <RunwayChart
        label={`Runway ${row.sku}`}
        speed={speed}
        onHand={onHand}
        inbound={inbound}
        send={send}
        targetDays={lead}
        startDate={new Date(now)}
        bands={runwayBands(horizon, narrow ? 330 : 520, lead)}
        emptyText="No sales in the window: no runway to draw."
        labels={{
          now: (cover, left) => (cover != null ? `Now · out from day ${cover}` : `Now · ${left} left`),
          after: (cover, left) => (cover != null ? `With this PO · out day ${cover}` : `With this PO · ${left} left`),
          send: (units) => `PO ${units}`,
          outBefore: (days) => `Out ${days} d before the PO lands`,
          target: (days) => `PO lands · day ${days}`,
          today: `Today ${shortDay(now)}`,
          day: runwayDayWords(horizon, lead, narrow ? 330 : 520),
        }}
      />
      {risk && <p className={`${styles.flag} ${styles.bad}`}><AlertTriangle size={14} aria-hidden />{risk}</p>}
    </section>
  )

  // ── stock now · on the way ──
  const places = stockRows(detail?.atp?.byLocation ?? row.byLocation)
  const stockNow = places.reduce((a, r) => a + (r.available ?? 0), 0)
  const stock = (
    <section className={styles.sec} aria-labelledby="sw-stock">
      <h3 className={styles.h3} id="sw-stock">Stock now · {stockNow}</h3>
      {places.length === 0 ? <p className={styles.note}>No stock in any place.</p> : narrow ? (
        <SummaryTable label="Stock now" columns={['Where · counts for', 'Available']} density="roomy" widths={['65%']}
          rows={places.map((p) => ({ id: p.id, cells: [
            <>{p.where}<span className="nds-summary-sub">{p.countsFor}</span></>,
            `${p.available ?? '—'}${p.reserved != null ? ` · ${p.reserved} reserved` : ''}`,
          ] }))} />
      ) : (
        <SummaryTable label="Stock now" columns={['Where', 'Available', 'Reserved', 'Counts for']} align={[undefined, 'right', 'right', 'left']}
          widths={['38%', '16%', '16%']}
          rows={places.map((p) => ({ id: p.id, cells: [p.where, p.available ?? '—', p.reserved ?? '—', p.countsFor] }))} />
      )}
    </section>
  )

  const way = onTheWayRows({ openPurchaseOrders: row.openPurchaseOrders, openShipments: detail?.atp?.openShipments ?? row.openShipments, fbaInbound: row.fbaInbound })
  const wayTotal = way.reduce((a, w) => a + w.units, 0)
  const wayHref: Partial<Record<string, string>> = { pos: `${PO_PAGE}?view=all`, inbound: '/fulfillment/inbound' }
  const links = (
    <div className={styles.row}>
      <Button size="sm" variant="link" asChild><Link href={`${PO_PAGE}?view=all`}>Purchase orders</Link></Button>
      <Button size="sm" variant="link" asChild><Link href="/fulfillment/inbound">Inbound</Link></Button>
      {!narrow && <Button size="sm" variant="link" asChild><Link href="/fulfillment/stock/transfers">Stock › Transfers</Link></Button>}
    </div>
  )
  const onTheWay = (
    <section className={styles.sec} aria-labelledby="sw-way">
      <h3 className={styles.h3} id="sw-way">On the way · {wayTotal}</h3>
      {narrow && wayTotal === 0 ? <p className={styles.note}>No open PO, inbound, transfer or Amazon receiving.</p> : (
        <SummaryTable label="On the way" columns={['On the way', 'Units', 'Lands']} align={[undefined, 'right', 'left']} widths={['55%', '20%']}
          rows={way.map((w) => ({ id: w.id, cells: [
            wayHref[w.id] ? <Link className="nds-cell-title-link" href={wayHref[w.id] as string}>{w.label}</Link> : w.label,
            w.units,
            w.lands,
          ] }))} />
      )}
      {links}
    </section>
  )

  const eventNode: ReactNode = event ? <p className={styles.flag}><CalendarDays size={14} aria-hidden />{event}</p> : null
  if (narrow) {
    return <div className={styles.stack}>{hero}{eventNode}{supply}{runway}{why}{stock}{onTheWay}</div>
  }
  return (
    <div className={styles.stack}>
      {hero}
      {eventNode}
      {supply}
      <div className={styles.split}>
        <div className={styles.col}>{why}</div>
        <div className={styles.col}>{runway}{stock}{onTheWay}</div>
      </div>
    </div>
  )
}

/** "Show the maths": the stored suggestion's inputs (live ReorderMathPanel): σ lead time, EOQ, MOQ / case pack, FX, landed cost. */
function Maths({ row, detail }: { row: WindowRow; detail: DetailBody | null }) {
  const rec = detail?.recommendation ?? null
  const safety = n(rec?.safetyStockUnits) ?? row.safetyStockUnits ?? null
  const rop = n(rec?.reorderPoint) ?? row.reorderPoint
  const eoq = n(rec?.eoqUnits) ?? row.eoqUnits ?? null
  const sdLead = n(rec?.leadTimeStdDevDays)
  const fx = n(rec?.fxRateUsed) ?? row.fxRateUsed ?? null
  const ccy = rec?.unitCostCurrency ?? row.unitCostCurrency ?? 'EUR'
  const unit = n(rec?.unitCostCents) ?? row.unitCostCents ?? null
  const landed = n(rec?.landedCostPerUnitCents) ?? row.landedCostPerUnitCents ?? null
  const freight = n(rec?.freightCostPerUnitCents)
  const constraints = rec?.constraintsApplied ?? row.constraintsApplied ?? []
  const effective = (row.totalAvailable ?? 0) + (row.inboundWithinLeadTime ?? 0)
  const lines: string[] = []
  if (safety != null) lines.push(`Safety = ${Math.round(safety)}${row.servicePercentEffective ? ` at ${Math.round(row.servicePercentEffective)} % service` : ''}${sdLead != null ? ` (σ lead time ${sdLead} d)` : ''}`)
  if (safety != null) lines.push(`Reorder point = ${Math.round(rop - safety)} + ${Math.round(safety)} = ${Math.round(rop)}`)
  if (eoq != null) lines.push(`EOQ = ${Math.round(eoq)}`)
  lines.push(`Shortfall = ${Math.round(rop)} − ${Math.round(effective)} = ${Math.round(rop - effective)} → order ${row.reorderQuantity}${constraints.length ? ` (${constraints.join(', ')})` : ''}`)
  if (landed != null) {
    const foreign = unit != null && ccy !== 'EUR' ? `${foreignWords(unit, ccy).replace(/[()]/g, '')}${fx ? ` ÷ ${fx}` : ''}` : unit != null ? unitEuros(unit) : null
    lines.push(`Landed cost ${unitEuros(landed)}${foreign ? ` = ${foreign}` : ''}${freight ? ` + freight and duty ${unitEuros(freight)}` : ''}`)
  }
  return (
    <>
      <ol className={styles.steps}>{lines.map((l) => <li key={l}>{l}</li>)}</ol>
      <p className={styles.small}>An event lift is inside the forecast once; it is never added again. Stock at Amazon also covers demand.</p>
    </>
  )
}
