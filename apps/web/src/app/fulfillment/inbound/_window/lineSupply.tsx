'use client'

/**
 * FBA v3 X08 (ISR v2 Lane S) — the supply status on the Lines of the Inbound window (board I12 + X08; phone I12WindowLinesPhone).
 * I12 stays as approved; only this:
 *
 *   useLineSupply   the lines' statuses through lane F's read (`useStockSupply`: GET /api/fulfillment/supply?ids=…, ≤ 200 a
 *                   read, read again with the window's own read and on `supply.status_changed` from the inbound stream)
 *   UrgentLine      above the Units bar, only when a line's SKU is Out or Critical: one sentence naming the SKUs and what
 *                   receiving them fixes; "Supply desk" opens Replenishment › Supply desk (FW-3)
 *   LineSupplyPill  under the product title: level + cover. A button that opens the M SupplyCard — a pop-over on a desk
 *                   (Esc closes, the focus goes back to the pill), a bottom sheet on a phone: both lanes, the next step,
 *                   "Supply story" opens the Stock product window on its Supply story tab (X06).
 *
 * Read only: nothing in the pop-over receives or decides — the line's own Next button does that. Never an FBA quantity.
 */
import { useMemo, useState, useSyncExternalStore } from 'react'
import { History, Radar } from 'lucide-react'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { Banner, DetailPopover, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SupplyCard, SupplyLevelPill, SUPPLY_LABELS, type SupplyLinkComponent } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { SUPPLY_DESK_HREF } from '../../_area/supply/StockSupplyParts'
import { useStockSupply } from '../../_area/supply/useStockSupply'
import { lineSupplyNext, lineSupplyRows, pillCover, pillName, supplyStoryHref, urgentView } from './linesSupplyModel'
import type { WindowLine, WindowShipment } from './windowModel'
import s from './window.module.css'

const LINK = Link as unknown as SupplyLinkComponent
const NO_NAVIGATE = () => {}

/** A line's supply status (null: not read yet, not judged, or the read failed — the line then shows no pill). */
export type LineSupplyOf = (line: WindowLine) => SupplyStatus | null

/** The lines' statuses: lane F's batched read; `stamp` (the window's own read time) reads them again. */
export function useLineSupply(shipment: WindowShipment, enabled: boolean, stamp: number | null): { supplyOf: LineSupplyOf; fbaUnread: boolean } {
  const rows = useMemo(() => lineSupplyRows(shipment.items), [shipment.items])
  const supply = useStockSupply({ rows, query: '', navigate: NO_NAVIGATE, enabled: enabled && rows.length > 0, stamp })
  const { store } = supply
  const version = useSyncExternalStore(store.subscribe, store.version, store.version)
  const supplyOf = useMemo<LineSupplyOf>(() => {
    const byLine = new Map(rows.map((r) => [r.id, r]))
    return (line: WindowLine) => {
      const row = byLine.get(line.id)
      if (!row) return null
      const view = store.view(row)
      return view.kind === 'status' ? view.status : null
    }
    // `version` is a dependency on purpose: a new read gives a new function, so the lines redraw.
  }, [rows, store, version])
  return { supplyOf, fbaUnread: supply.fbaUnread }
}

/** The Urgent line above the Units bar (nothing when no line's SKU is Out or Critical). */
export function UrgentLine({ lines, supplyOf, receivable }: { lines: readonly WindowLine[]; supplyOf: LineSupplyOf; receivable: boolean }) {
  const v = urgentView(lines, supplyOf, receivable)
  if (!v) return null
  return (
    <Banner tone="danger" title={v.title}
      action={<Button asChild size="sm" variant="link"><Link href={SUPPLY_DESK_HREF}><Radar size={13} aria-hidden /> Supply desk</Link></Button>}>
      {v.sentence}
    </Banner>
  )
}

function SupplyPanel({ line, status, fbaUnread, receivable, phone }: { line: WindowLine; status: SupplyStatus; fbaUnread: boolean; receivable: boolean; phone: boolean }) {
  const next = lineSupplyNext(line, status, receivable)
  return (
    <div className={s.supplyPanel}>
      {/* No button to act: the line's own Next does that (an empty href hides the card's one button). */}
      <SupplyCard status={status} layout={phone ? 'phone' : 'auto'} className={s.supplyCard} linkAs={LINK} action={{ href: '' }} fbaMissing={fbaUnread ? 'not-read' : 'not-sold'}
        nextWords={next?.words} nextDetail={next?.detail} />
      <div className={s.supplyStory}>
        <Button asChild size="sm" variant="link"><Link href={supplyStoryHref(line.sku)}><History size={13} aria-hidden /> {SUPPLY_LABELS.story}</Link></Button>
      </div>
    </div>
  )
}

function PillFace({ status }: { status: SupplyStatus }) {
  return (
    <>
      <SupplyLevelPill level={status.level} />
      <span className={s.supplyCover} title={pillCover(status)}>{pillCover(status)}</span>
    </>
  )
}

/** The line's supply pill: level + cover; opens the M card (desk: pop-over, phone: bottom sheet). */
export function LineSupplyPill({ line, status, fbaUnread, receivable, phone }: { line: WindowLine; status: SupplyStatus | null; fbaUnread: boolean; receivable: boolean; phone: boolean }) {
  const [sheet, setSheet] = useState(false)
  if (!status) return null
  const name = pillName(line.sku, status)
  if (phone) {
    return (
      <>
        <Button size="sm" variant="quiet" className={s.supplyPill} aria-label={name} aria-haspopup="dialog" onClick={() => setSheet(true)}>
          <PillFace status={status} />
        </Button>
        <Modal open={sheet} onClose={() => setSheet(false)} sheet size="md" title={line.sku} aria-label={`Supply status of ${line.sku}`}>
          <SupplyPanel line={line} status={status} fbaUnread={fbaUnread} receivable={receivable} phone />
        </Modal>
      </>
    )
  }
  return (
    <DetailPopover trigger={<PillFace status={status} />} triggerLabel={name} triggerClassName={s.supplyPill} panelClassName={s.supplyPop}
      label={`Supply status of ${line.sku}`} hoverDelay={0}>
      <SupplyPanel line={line} status={status} fbaUnread={fbaUnread} receivable={receivable} phone={false} />
    </DetailPopover>
  )
}
