'use client'

import { useState, type ReactElement } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { CircleSlash, FileText, Hourglass, MapPin, Package, Undo2 } from 'lucide-react'
import { FilterChip } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { StateChip } from '../../../../../../lib/order-cells/view/StateChip'
import { RecordPicture } from '../../../../../../lib/record-picture/view/RecordPicture'
import { Section } from '../../../../../../lib/record-sections/Kit' // F-OS-101: the Production kit, in place
import { tabHref } from '../../../../../_shared/record-frame/address'
import type { Order } from '../../../api'
import type { OrderRecordModel } from '../../record-model'
import { LineMenuButton } from '../../view/LineMenu'
import { barOf, filteredRows, makingWordOf, PART_LOOK, pieceRowsOf, type Part, type PieceFilter, type PieceRow } from '../look'
import { rowBasketsOf, type RowBasketFacts } from '../look' // owr-buildc-f6 (W17): the baskets' department and names per row
import { DeptChip } from '../../../../../../lib/department/view/DeptChip' // owr-buildc-f6 (W17)
import type { Department } from '../../../../../../lib/department/model'
import { cellsOf, whereAnswer, type AtWarehouse, type Received, type WhereModel } from '../where'
import { copyLinkTo, kitId, shipmentHref } from './hrefs'
import { useShipSay } from './say'
import { useLineLabels } from '../../../../../../lib/order-lines/line-label' // owr-a-f15b (W10): a line's name
import { sized } from '../../../../../../lib/size'

/**
 * F-OS-102 (order SHIPMENTS tab) — section 1 "Where every garment is" (#left), look-matched in owb-ss-lm1d (ship.js `shipmentsTab`
 * "1 — where every garment is"; walk 56): ONE bar that adds up to what was ordered (Delivered · Shipped · At our warehouse · Packed · On
 * a draft shipment · Ready to ship · In production …, three greens say how far a piece is), the chips under it that FILTER the table
 * (Ordered · each part, with its dot and count), and the piece table — Piece · Where it is · Shipment · Parcel — one row per style ·
 * colour · size and place, the shipment a link to its page (Warehouse), the parcel with its number. A phone stacks each row into a small
 * card. The old style cards' size grids and facts live on each shipment's page now (Lines: the order's lines on it as size grids and
 * what stays on backorder) and on Lines (Close remaining lines…). Draws its model (where.ts, look.ts); reads nothing.
 */
export function WhereSection({ order, model, where, atWarehouse = null, received = null }: { order: Order; model: OrderRecordModel; where: WhereModel; atWarehouse?: AtWarehouse | null; received?: Received | null }) {
  const t = useT('order-shipments')
  const say = useShipSay()
  const search = useSearchParams()?.toString() ?? ''
  const [filter, setFilter] = useState<PieceFilter>('all')
  const labels = useLineLabels(order.lines) // owr-a-f15b (F15 W10; P ship.js:34 → rec.js:61 lineLabel): a piece row names its line, "Race suit 1"
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  const title = t('where.title')
  const info = <p>{t('where.info')}</p>
  const more = <LineMenuButton label={t('where.more')} items={[{ id: 'lines', label: t('where.openLines'), href: tabHref(recordHref, 'lines', search) }, { id: 'copy', label: t('where.copyLink'), onSelect: () => copyLinkTo('left') }]} />
  // The prototype's head says no sentence here (its count is the head's chip): a state that says it in one line, or today's figures, still do.
  const answer = where.state !== 'goods' || where.mode === 'today' ? whereAnswer(where, order).map(say).join(' · ') : null
  if (where.state !== 'goods') {
    return (
      <Section id={kitId('left')} title={title} answer={answer} info={info} more={more} icon={<MapPin />} tone="blue" count={null} /* owb-ss-lm1e: ship.js sec(pin, blue); no pieces to count in this state */>
        {null}
      </Section>
    )
  }
  const parts = barOf(where, order.chain.shipments)
  const rows = pieceRowsOf(order, where, cellsOf(order, order.chain.shipments, received, atWarehouse), atWarehouse, received, labels)
  const shown = filteredRows(rows, parts.some((part) => part.part === filter) ? filter : 'all')
  const pressed: PieceFilter = parts.some((part) => part.part === filter) ? filter : 'all'
  const making = makingWordOf(order)
  // owr-buildc-f6 (W17; P ship.js:25-28, :157): a row in work says its line's department, and the basket names where a row is the line's
  // only one of its place (S5's baskets the page reads; none: today's chip).
  const baskets = rowBasketsOf(rows, model.flow?.baskets)
  const partWord = (part: Part): string => t(part === 'making' ? `where.part.${making}` : `where.part.${part}`)
  return (
    <Section id={kitId('left')} title={title} answer={answer} info={info} more={more} icon={<MapPin />} tone="blue" count={where.ordered} /* owb-ss-lm1e: ship.js sec(pin, blue, n = ordered) */>
      <div className="fw-os-where">
        <div className="fw-os-wbar" role="img" aria-label={parts.map((part) => `${part.n} ${partWord(part.part)}`).join(', ')}>
          {parts.map((part) => (
            <i key={part.part} className={`fw-os-wpart is-${PART_LOOK[part.part].tone} is-q${PART_LOOK[part.part].strength}`} style={{ flexGrow: part.n }} />
          ))}
        </div>
        <div className="fw-os-wleg" role="group" aria-label={t('where.filter')}>
          <FilterChip pressed={pressed === 'all'} count={where.ordered} onClick={() => setFilter('all')}>
            {t('where.part.ordered')}
          </FilterChip>
          {parts.map((part) => (
            <FilterChip key={part.part} pressed={pressed === part.part} count={part.n} onClick={() => setFilter(part.part)}>
              <i className={`fw-os-wdot is-${PART_LOOK[part.part].tone} is-q${PART_LOOK[part.part].strength}`} aria-hidden /> {partWord(part.part)}
            </FilterChip>
          ))}
        </div>
        {rows.length > 0 ? (
          <div className="fw-os-pt" role="table" aria-label={t('where.tableOf', { number: order.number })}>
            <div className="fw-os-pr is-hd" role="row">
              <span role="columnheader">
                <span className="nds-vh">{t('where.col.picture')}</span>
              </span>
              <span role="columnheader">{t('where.col.piece')}</span>
              <span role="columnheader">{t('where.col.where')}</span>
              <span role="columnheader">{t('where.col.shipment')}</span>
              <span role="columnheader">{t('where.col.parcel')}</span>
            </div>
            {shown.length > 0 ? (
              shown.map((row) => <PieceRowView key={row.key} row={row} order={order} model={model} partWord={partWord} baskets={baskets.get(row.key) ?? null} />)
            ) : (
              <div className="fw-os-pr" role="row">
                <span role="cell" className="fw-os-mu">
                  {t('where.noneOfKind')}
                </span>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Section>
  )
}

/** The chip of a piece in "Where it is": the SAME chip as the order's status for that place; a place only a shipment has is a line chip. */
function WhereChip({ part, order, partWord, dept = null }: { part: Part; order: Order; partWord: (part: Part) => string; /** owr-buildc-f6 (W17): a row in work — its line's department. */ dept?: Department | null }): ReactElement {
  if (part === 'making' && dept) return <DeptChip dept={dept} /> // owr-buildc-f6 (W17; P ship.js:28 stageChip(basket.stage, short))
  if (part === 'delivered') return <StateChip life="DELIVERED" />
  if (part === 'shipped') return <StateChip life="SHIPPED" />
  if (part === 'atWarehouse') return <StateChip life="AT_OUR_WAREHOUSE" />
  if (part === 'ready') return <StateChip life="READY_TO_SHIP" />
  if (part === 'making') return makingWordOf(order) === 'waits' ? <StateChip chip={{ words: partWord(part), tone: 'neutral', mark: Hourglass, line: true }} /> : <StateChip life="IN_PRODUCTION" />
  if (part === 'packed' || part === 'planned') return <StateChip chip={{ words: partWord(part), tone: 'violet', mark: Package, line: true }} /> // owr-s3-20 (R7-3; ship.js:26 whereChip: packed is violet, as the bar)
  if (part === 'draft') return <StateChip chip={{ words: partWord(part), tone: 'purple', mark: FileText, line: true }} /> // owr-s3-20 (R7-3; ship.js:26 whereChip: draft is purple, as the bar)
  if (part === 'back') return <StateChip chip={{ words: partWord(part), tone: 'warning', mark: Undo2, line: true }} />
  return <StateChip chip={{ words: partWord(part), tone: 'neutral', mark: CircleSlash, line: true }} />
}

function PieceRowView({ row, order, model, partWord, baskets = null }: { row: PieceRow; order: Order; model: OrderRecordModel; partWord: (part: Part) => string; /** owr-buildc-f6 (W17) */ baskets?: RowBasketFacts | null }) {
  const t = useT('order-shipments')
  const label = row.size ? `${row.label} · ${sized(row.size)}` : row.label
  return (
    <div className="fw-os-pr" role="row">
      <span role="cell" className="fw-os-pc">
        {/* owb-ss-lm4g: a held address needs its picture row, or the part stays in its "reading" face and never draws it */}
        <RecordPicture source="order" recordId={`${order.id}:${row.lineId}`} number={label} size="cell" picture={row.picture ? { styleId: '', styleCode: '', styleName: label, fileId: null, small: true } : null} held={row.picture} read={null} />
      </span>
      <span role="cell" className="fw-os-pn">
        <b>{label}</b>
        {row.pieces > 1 ? <span className="fw-os-mu"> · {t('where.pieces', { count: row.pieces })}</span> : null}
        {/* owr-buildc-f6 (W17; P ship.js:157 the basket id, mono, small, quiet): the row's baskets by name. */}
        {baskets && baskets.names.length > 0 ? (
          <>
            {' '}
            <span className="fw-os-mu fw-os-code">{baskets.names.join(' · ')}</span>
          </>
        ) : null}
      </span>
      <span role="cell" data-l={t('where.col.where')}>
        <WhereChip part={row.part} order={order} partWord={partWord} dept={baskets?.dept ?? null} />
      </span>
      <span role="cell" data-l={t('where.col.shipment')}>
        {row.shipment ? (
          <Link className="fw-pt-link fw-os-nw" href={shipmentHref(model.prefix, order.companyId, row.shipment)}>
            {row.shipment.number}
          </Link>
        ) : (
          <span className="fw-os-mu">—</span>
        )}
      </span>
      <span role="cell" data-l={t('where.col.parcel')}>
        {row.parcel ? (
          <>
            {t('where.parcel', { seq: row.parcel.seq })}
            {row.parcel.number ? (
              <>
                {' · '}
                <span className="fw-os-code">{row.parcel.number}</span>
              </>
            ) : null}
          </>
        ) : (
          <span className="fw-os-mu">—</span>
        )}
      </span>
    </div>
  )
}
