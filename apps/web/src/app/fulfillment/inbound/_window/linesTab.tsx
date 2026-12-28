'use client'

/**
 * ISR v2 IN-5 — the window's Lines tab (boards I12 Lines, I12b In transit, I12P phone).
 *
 *   arrived (I12)     "Units 56 of 60 received · 50 in stock · 6 to decide", the share bar good / held / failed / scrapped /
 *                     not here yet; Fill all expected (opens Receive for the shipment) · Print receiving sheet; one row per
 *                     line: product, expected, received meter, good, held, failed, scrapped, lot · expiry, unit cost in
 *                     EUR and the PO currency, Next (Done · Decide n in Quality check · Receive n)
 *   on the way (I12b) the lines (expected, unit cost, rate) beside "Carrier and tracking"
 *   phone (I12P)      one card per line: the received meter, good · held · failed, lot, unit cost, Next
 *
 * The pencil on Expected edits the line's expected quantity in place (PATCH …/items/:itemId, version-checked). The own
 * tracking link field comes with Edit details (IN-6); it is left out here, not drawn dead.
 *
 * FBA v3 X08 (`lineSupply.tsx`): the Urgent line above the Units bar (a line's SKU Out or Critical) and a supply pill
 * under each line's title that opens the SKU's supply card. Read only.
 */
import { useState, type ReactNode } from 'react'
import { CheckCircle2, ExternalLink, Pencil, Printer } from 'lucide-react'
import { Card, KeyValue, Thumbnail, useNarrow } from '@/design-system/components'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { dayWords } from '../../_lib/whenWords'
import { trackingView } from '../_arrivals/arrivalsModel'
import { countProblem, typedCount } from '@/lib/typed-count'
import { LineSupplyPill, UrgentLine, useLineSupply } from './lineSupply'
import {
  costOf, expectedEditCloses, lineNext, lineTitle, lineUnits, lotOf, unitsOf,
  type ExpectedEditOutcome, type UnitsView, type WindowLine, type WindowShipment,
} from './windowModel'
import s from './window.module.css'

export interface LinesTabProps {
  shipment: WindowShipment
  /** Goods can still come in (the Receive dialog); otherwise Receive n is not offered. */
  receivable: boolean
  /** Why receiving is held (no permission, working…); null = it can. */
  receiveHeld: string | null
  /** The receive page of this shipment (until the Receive desk, IN-7). */
  receiveHref: string
  /** Why editing an expected quantity is held; null = it can. */
  editHeld: string | null
  /** Save a line's expected quantity (PATCH …/items/:itemId with the version shown); true when saved. */
  onEditExpected: (line: WindowLine, quantity: number) => Promise<ExpectedEditOutcome>
  onPrint: () => void
  qcHref: string
  /** Opens the lot's recall lookup. */
  onLot: (lot: string) => void
  /** X08: the window's own read time; the lines' supply statuses are read again with it. */
  supplyStamp?: number | null
}

const ON_THE_WAY = new Set(['DRAFT', 'SUBMITTED', 'IN_TRANSIT'])

export function LinesTab(props: LinesTabProps) {
  const { shipment } = props
  const units = unitsOf(shipment)
  if (ON_THE_WAY.has(shipment.status) && units.received === 0) return <OnTheWay shipment={shipment} />
  return <Arrived {...props} units={units} />
}

function UnitsBar({ units }: { units: UnitsView }) {
  const segments: StageSegment[] = [
    { id: 'good', label: 'Good', value: units.good, tone: 'good' },
    { id: 'held', label: 'Held', value: units.held, tone: 'warn' },
    { id: 'failed', label: 'Failed', value: units.failed, tone: 'bad' },
    { id: 'scrapped', label: 'Scrapped', value: units.scrapped, tone: 'neutral' },
    { id: 'notHere', label: 'Not here yet', value: units.notHere, tone: 'seq-1' },
  ]
  const summary = (
    <span className={s.unitsSummary}>
      <b>{units.received}</b> of {units.expected} received · <b>{units.good}</b> in stock
      {units.toDecide > 0 && <> · <span className={s.toDecide}>{units.toDecide} to decide</span></>}
    </span>
  )
  return (
    <StageBar
      variant="share"
      label="Units of this shipment"
      title="Units"
      summary={summary}
      summaryTitle={`${units.received} of ${units.expected} received · ${units.good} in stock · ${units.toDecide} to decide`}
      noun="units"
      segments={segments}
    />
  )
}

function Arrived({ shipment, units, receivable, receiveHeld, receiveHref, editHeld, onEditExpected, onPrint, qcHref, onLot, supplyStamp = null }: LinesTabProps & { units: UnitsView }) {
  const narrow = useNarrow()
  const fillHeld = receiveHeld ?? (units.notHere > 0 ? null : 'Every line has all its units.')
  const { supplyOf, fbaUnread } = useLineSupply(shipment, true, supplyStamp)
  const pill = (l: WindowLine) => <LineSupplyPill line={l} status={supplyOf(l)} fbaUnread={fbaUnread} receivable={receivable} phone={narrow} />
  return (
    <div className={s.stack}>
      <UrgentLine lines={shipment.items} supplyOf={supplyOf} receivable={receivable} />
      <div className={s.unitsRow}>
        <div className={s.grow}><UnitsBar units={units} /></div>
        {!narrow && (
          <div className={s.unitsTools}>
            {receivable && <ReceiveLink href={receiveHref} held={fillHeld} title="Opens Receive for this shipment: Fill all expected is in its header, after one confirm">Fill all expected</ReceiveLink>}
            <Button size="sm" variant="quiet" onClick={onPrint}><Printer size={14} aria-hidden /> Print receiving sheet</Button>
          </div>
        )}
      </div>
      {narrow ? (
        <div className={s.cards}>
          {shipment.items.map((l) => (
            <LineCard key={l.id} line={l} shipment={shipment} supply={pill(l)} next={<NextCell line={l} receivable={receivable} receiveHeld={receiveHeld} receiveHref={receiveHref} qcHref={qcHref} touch />} />
          ))}
        </div>
      ) : (
        <GridDensityProvider value="compact">
          <div className={s.scroll}>
            <div role="table" aria-label="Lines" className={`${s.table} ${s.linesTable}`}>
              <div role="row" className={`${s.tr} ${s.lineRow} ${s.th}`}>
                <span role="columnheader">Product</span>
                <span role="columnheader" className={s.right}>Expected</span>
                <span role="columnheader">Received</span>
                <span role="columnheader" className={s.right}>Good</span>
                <span role="columnheader" className={s.right}>Held</span>
                <span role="columnheader" className={s.right}>Failed</span>
                <span role="columnheader" className={s.right}>Scrapped</span>
                <span role="columnheader">Lot · expiry</span>
                <span role="columnheader" className={s.right}>Unit cost</span>
                <span role="columnheader">Next</span>
              </div>
              {shipment.items.map((l) => {
                const u = lineUnits(l)
                const lot = lotOf(l)
                const cost = costOf(l, shipment)
                return (
                  <div key={l.id} role="row" className={`${s.tr} ${s.lineRow}`}>
                    <span role="cell"><Product line={l} supply={pill(l)} /></span>
                    <span role="cell" className={s.right}><ExpectedCell line={l} held={editHeld} onSave={onEditExpected} /></span>
                    <span role="cell"><LineMeter line={l} /></span>
                    <span role="cell" className={s.right}>{u.good}</span>
                    <span role="cell" className={s.right}>{u.held > 0 ? <Tag tone="warning">{u.held}</Tag> : 0}</span>
                    <span role="cell" className={s.right}>{u.failed > 0 ? <Tag tone="danger">{u.failed}</Tag> : 0}</span>
                    <span role="cell" className={s.right}>{u.scrapped}</span>
                    <span role="cell">
                      {lot.lot
                        ? <Button variant="link" inline className={s.lotLink} onClick={() => onLot(lot.lot as string)} title={`Who else received lot ${lot.lot}`}>{lot.lot}</Button>
                        : null}
                      <span className="nds-cell-sub">{lot.expiry}</span>
                    </span>
                    <span role="cell" className={s.right}>
                      <span className={s.cost}>{cost.main}{cost.original && <span className={s.muted}> {cost.original}</span>}</span>
                      {cost.note && <span className="nds-cell-sub">{cost.note}</span>}
                    </span>
                    <span role="cell"><NextCell line={l} receivable={receivable} receiveHeld={receiveHeld} receiveHref={receiveHref} qcHref={qcHref} /></span>
                  </div>
                )
              })}
            </div>
          </div>
        </GridDensityProvider>
      )}
      <p className={s.note}>
        Good units are in stock at {shipment.warehouse?.code ?? 'the warehouse'}. Held and failed units are counted here only, not in
        stock. A lot opens its recall lookup.
      </p>
    </div>
  )
}

/** A line's product: thumbnail, title, SKU · variant, (X08: the supply pill). */
export function Product({ line, supply }: { line: WindowLine; supply?: ReactNode }) {
  return (
    <span className="nds-cell-identity">
      <Thumbnail src={line.product?.thumbnailUrl ?? null} alt={lineTitle(line)} />
      <span className="nds-cell-identity-meta">
        <span className="nds-cell-title-row">{lineTitle(line)}</span>
        <span className="nds-cell-sub"><span className="nds-cell-sku" title={line.sku}>{line.sku}</span>{line.product?.variant && <span>{line.product.variant}</span>}</span>
        {supply}
      </span>
    </span>
  )
}

function LineMeter({ line }: { line: WindowLine }) {
  const u = lineUnits(line)
  const words = `${line.quantityReceived} of ${line.quantityExpected}`
  return (
    <StageBar
      variant="meter"
      size="sm"
      label={`Received of ${line.sku}`}
      segments={[
        { id: 'good', label: 'good', value: u.good, tone: 'good' },
        { id: 'held', label: 'held', value: u.held, tone: 'warn' },
        { id: 'failed', label: 'failed', value: u.failed, tone: 'bad' },
        { id: 'scrapped', label: 'scrapped', value: u.scrapped, tone: 'neutral' },
      ]}
      max={Math.max(line.quantityExpected, line.quantityReceived, 1)}
      words={<><b>{line.quantityReceived}</b> of {line.quantityExpected}</>}
      wordsText={words}
    />
  )
}

function NextCell({ line, receivable, receiveHeld, receiveHref, qcHref, touch = false }: {
  line: WindowLine; receivable: boolean; receiveHeld: string | null; receiveHref: string; qcHref: string; touch?: boolean
}) {
  const next = lineNext(line, receivable)
  if (next.kind === 'done') return <span className={s.done}><CheckCircle2 size={14} aria-hidden /> Done</span>
  if (next.kind === 'decide') {
    return <Button size="sm" touch={touch} className={touch ? s.wide : undefined} asChild><Link href={qcHref} title={`Decide the ${next.n} held or failed units of ${line.sku} in Quality check`}>Decide {next.n}</Link></Button>
  }
  if (next.kind === 'receive') {
    return (
      <ReceiveLink href={`${receiveHref}&line=${encodeURIComponent(line.id)}`} held={receiveHeld} touch={touch} variant={touch ? 'secondary' : 'quiet'} label={`Receive ${next.n} of ${line.sku}`}
        title={`Opens Receive for this shipment: ${next.n} of ${line.sku} not here yet`}>
        Receive {next.n}
      </ReceiveLink>
    )
  }
  return <span className="nds-cell-muted">—</span>
}

/** Receive goes to the shipment's receive page (I12: "Receive the rest (I20ReceiveDesk)"); held → a held button. */
export function ReceiveLink({ href, held, touch = false, wide = touch, variant = 'secondary', label, title, children }: {
  href: string; held: string | null; touch?: boolean; /** The whole width: a finger's default, not in a window's foot. */ wide?: boolean; variant?: 'primary' | 'secondary' | 'quiet'; label?: string; title?: string; children: ReactNode
}) {
  const cls = wide ? s.wide : undefined
  const size = touch ? 'md' : 'sm'
  if (held) return <Button size={size} touch={touch} variant={variant} className={cls} heldReason={held} aria-label={label}>{children}</Button>
  return <Button size={size} touch={touch} variant={variant} className={cls} asChild><Link href={href} aria-label={label} title={title}>{children}</Link></Button>
}

/** I12 pencil: the expected quantity edited in place. Enter saves (with the version shown), Escape cancels. */
function ExpectedCell({ line, held, onSave }: { line: WindowLine; held: string | null; onSave: LinesTabProps['onEditExpected'] }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  if (draft === null) {
    return (
      <span className={s.expected}>
        <b>{line.quantityExpected}</b>
        <Button size="xs" variant="quiet" className="icon" aria-label={`Edit the expected quantity of ${line.sku}`} title="Edit the expected quantity"
          heldReason={held} onClick={() => setDraft(String(line.quantityExpected))}>
          <Pencil size={13} aria-hidden />
        </Button>
      </span>
    )
  }
  const n = typedCount(draft)
  const bad = n == null
  const save = async () => {
    if (n == null || saving) return
    if (n === line.quantityExpected) { setDraft(null); return }
    setSaving(true)
    const outcome = await onSave(line, n)
    setSaving(false)
    if (expectedEditCloses(outcome)) setDraft(null)
  }
  return (
    <Input
      inputMode="numeric" autoFocus className={s.expectedInput} title={bad ? countProblem(draft) : undefined}
      aria-label={`Expected quantity of ${line.sku}: Enter saves, Escape cancels`} aria-invalid={bad || undefined}
      value={draft} readOnly={saving} aria-busy={saving || undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (!saving) setDraft(null) }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null) }
        else if (e.key === 'Enter') { e.preventDefault(); void save() }
      }}
    />
  )
}

function LineCard({ line, shipment, supply, next }: { line: WindowLine; shipment: WindowShipment; supply?: ReactNode; next: ReactNode }) {
  const u = lineUnits(line)
  const lot = lotOf(line)
  const cost = costOf(line, shipment)
  return (
    <div className={s.lineCard}>
      <Product line={line} supply={supply} />
      <LineMeter line={line} />
      <KeyValue dense labelCase="sentence" items={[
        { label: 'Good · held · failed', value: `${u.good} · ${u.held} · ${u.failed}` },
        { label: 'Lot', value: lot.lot ? `${lot.lot} · ${lot.expiry}` : lot.expiry },
        { label: 'Unit cost', value: <>{cost.main}{cost.original && <span className={s.muted}> {cost.original}</span>}</> },
      ]} />
      {next}
    </div>
  )
}

// ── I12b: on the way ──

function OnTheWay({ shipment }: { shipment: WindowShipment }) {
  const narrow = useNarrow()
  const units = unitsOf(shipment)
  const t = trackingView(shipment)
  const eta = shipment.expectedAt ? dayWords(shipment.expectedAt, { timeZone: 'Europe/Rome' }) : null
  const confirmed = !!shipment.purchaseOrder?.supplierConfirmedDeliveryDate
  const ownRef = shipment.reference?.trim() && !(shipment.purchaseOrder?.poNumber && shipment.reference.includes(shipment.purchaseOrder.poNumber))
    ? shipment.reference.trim() : null
  return (
    <div className={s.stack}>
      <div className={narrow ? s.stack : s.twoCol}>
        <Card header={`Lines · ${shipment.items.length} · ${units.expected} units`} padded={false}>
          {narrow ? (
            <div className={s.cardsInCard}>
              {shipment.items.map((l) => {
                const cost = costOf(l, shipment)
                return (
                  <div key={l.id} className={s.lineCardFlat}>
                    <Product line={l} />
                    <KeyValue dense labelCase="sentence" items={[
                      { label: 'Expected', value: l.quantityExpected },
                      { label: 'Unit cost', value: <>{cost.main}{cost.original && <span className={s.muted}> {cost.original}</span>}</>, hint: cost.note ?? undefined },
                    ]} />
                  </div>
                )
              })}
            </div>
          ) : (
            <GridDensityProvider value="compact">
              <div role="table" aria-label="Lines" className={s.table}>
                <div role="row" className={`${s.tr} ${s.transitRow} ${s.th}`}>
                  <span role="columnheader">Product</span>
                  <span role="columnheader" className={s.right}>Expected</span>
                  <span role="columnheader" className={s.right}>Unit cost</span>
                  <span role="columnheader" className={s.right}>Rate</span>
                </div>
                {shipment.items.map((l) => {
                  const cost = costOf(l, shipment)
                  return (
                    <div key={l.id} role="row" className={`${s.tr} ${s.transitRow}`}>
                      <span role="cell"><Product line={l} /></span>
                      <span role="cell" className={s.right}>{l.quantityExpected}</span>
                      <span role="cell" className={s.right}>{cost.main}{cost.original && <span className={s.muted}> {cost.original}</span>}</span>
                      <span role="cell" className={s.right}>{cost.note ? cost.note.replace(/^PO in \w+ · /, '') : '—'}</span>
                    </div>
                  )
                })}
              </div>
            </GridDensityProvider>
          )}
        </Card>
        <Card header="Carrier and tracking">
          <KeyValue columns={narrow ? 1 : 3} phoneColumns={2} items={[
            { label: 'Carrier', value: t.carrier ?? 'Not set' },
            {
              label: 'Tracking',
              value: t.number
                ? (t.href ? <a className={s.extLink} href={t.href} target="_blank" rel="noopener noreferrer" title="Opens the carrier's tracking page">{t.number} <ExternalLink size={12} aria-hidden /></a> : t.number)
                : 'No tracking yet',
            },
            { label: 'Link', value: !t.number ? '—' : t.ownLink ? 'The shipment\'s own link' : t.href ? `Built from the ${t.carrier} template` : 'No template for this carrier' },
            { label: 'ETA', value: eta ?? 'No ETA', hint: eta && confirmed ? 'supplier confirmed' : undefined },
            { label: 'Reference', value: ownRef ?? '—' },
            { label: 'ASN', value: shipment.asnNumber?.trim() || '—' },
          ]} />
        </Card>
      </div>
      {shipment.status !== 'DRAFT' && <p className={s.note}>Status moves from here: Mark arrived. Nothing is counted until it is at the door.</p>}
    </div>
  )
}
