'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { memo, type ReactNode } from 'react'
import Link from 'next/link'
import { BarChart3, Check, ChevronDown, ChevronRight, CircleAlert, Lock, Plus, Send, Trash2, Undo2, X } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'

import { actionsColumn, type ColDef, type ICellRendererParams, type RowVerb, type RowVerbs } from '@nexus/ui/grid'
import { ORDER_LIFE, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { StateChip } from '../../order-cells/view/StateChip'
import { lifeOfStatus, type OrderStatusCode } from '../../order-cells/model'
import { DeptChip } from '../../department/view/DeptChip'
import type { Department } from '../../department/model'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import { absAmount, euroWords } from '../decimal-sum'
import { DeptDots } from '../../orders-sheet/view/DeptDots' // owr-s4-20d (K17): the ONE department bar part, read-only reuse
import { paidWithVat } from '../../lines-grid/vat-on-top'
import { equalOf, factoryTagOf, lineDepartmentOf, lineProblemOf, listTipOf, mainActOf, mayAddPiece, mayBack, mayDeleteDraft, mayTypeOurs, mayTypeOwn, orderEqualOf, orderKey, orderNameOf, orderPictureOf, orderStepsOf, pieceNoOf, sideActOf, type ActMay, type InPlaceAct, type HrefAct, type PriceColumn, type PricesDoor, type SheetRow, type Totals } from '../model'
import type { PriceLine, PriceOrder } from '../schema'

/**
 * owr-s4-4 step 4.1 — the Prices sheet's cells (prototype sheet.js `sheetCell` prices :66-113, `sheetIdentity`): the pinned order column
 * (chevron, P / C, the picture, the number as a door), the order's figures on its P row, each line's two prices on its C row (the own
 * price typed on the portal; the factory's with its tag, the office's typed on an ORDER line, its undo arrow), "Equal?" ("✓ Equal" or the
 * red "≠ € 40" that opens the window) and the totals row. They draw what the grid's context says; they fetch nothing.
 */

/** A totals row under the orders (P rows' kind is the order, C the line, T the totals). */
export type GridRow = SheetRow | { readonly key: 'totals'; readonly kind: 'T'; readonly order: null; readonly line: null }

export interface PricesContext {
  readonly door: PricesDoor
  readonly t: Translate
  readonly locale: Locale
  readonly shut: ReadonlySet<string>
  readonly totals: Totals
  readonly mayPrice: boolean
  /** owr-s4-4: who may do which act of the act column (Send… · Confirm · Withdraw · Ask to cancel). */
  readonly acts: ActMay
  /** The department of a stage number (the line's "Where it is"). */
  readonly department: (no: number) => Department | null
  /** Where an order opens for an act: its page ("Open"), or the page that holds the act (Send…, Confirm, Withdraw, Ask to cancel). */
  /** The row's own page; `act` asks it for an act (the act column's, or the "+": `add`, owr-s4-35). */
  readonly hrefOf: (order: PriceOrder, act?: HrefAct) => string
  readonly onToggle: (orderKey: string) => void
  readonly onEqual: (order: PriceOrder, line: PriceLine) => void
  readonly onBack: (order: PriceOrder, line: PriceLine) => void
  /** owr-s4-23: the draft row's bin — opens "Delete this draft?" (the sheet's DeleteDraftWindow); absent: no bin. */
  readonly onDeleteDraft?: (order: PriceOrder) => void
  /** owr-s4-f7 (PORTAL H11): Send…, Withdraw and Ask to cancel act IN PLACE (the page's own); absent: each is its page's link. */
  readonly onRowAct?: (order: PriceOrder, act: InPlaceAct) => void
  /** owr-s4-f2b (PRODUCTS row 16; prototype sheet.js:128 "Open the mockup"): the line's picture opens its mockup file; absent: a picture. */
  readonly onOpenMockup?: (mockup: { readonly fileId: string; readonly name: string }, returnTo: HTMLElement | null) => void
}

type CellParams = ICellRendererParams<GridRow, unknown, PricesContext>

const muted = (words: string) => <span className="fw-prs-muted">{words}</span>
const dash = () => muted('—')

/**
 * owr-s4-f2 (PRODUCTS row 15; P sheet.js:85 `door:['go', page]`, :105): "Where it is" is a DOOR — the P row's state to the order page, a
 * piece's place to the office's Production tab / the portal's order page. Enter on the cell opens it too (PricesSheet onCellKeyDown).
 */
function WhereDoor({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  return (
    <Link href={href} className="fw-prs-door" title={label}>
      {children}
    </Link>
  )
}

/**
 * owr-s4-14a (look S4 K11, P1 / P7 / P8 / P14) — an order's picture as the design draws it: its first piece's picture with "+n" for the
 * other pieces in the corner (prototype js/ui.js:14 `orderPic`, css/v2.css:63 `.pic .more`), built from the order's lines (`orderPictureOf`;
 * the read sends each line's picture, never the order's). ONE picture part with "+N": lib/record-picture's RecordPicture (the orders
 * sheet's, the band's, Home's), given the line's address it already holds — nothing is read. The sheet's row: 30 px (`log`, js/sheet.js:127
 * `orderPage(o, 30)`); a phone card: 64 px (`board`, js/sheet.js:237 `orderPic(o, 64)`). owr-s4-15a (round 2 open point): the ≠ window
 * draws it too, for its ONE line (`{ id, lines: [line] }`: that line's picture, no "+n" — js/sheet.js:271 `itemPic(it, 84)`), 84 px there
 * (prices-sheet.css `.fw-prs-win-head`); the order's own `picture` (always null in the read) is drawn nowhere any more.
 */
export function OrderPicture({ order, label, size }: { order: Pick<PriceOrder, 'id' | 'lines'>; label: string; size: 'log' | 'board' }) {
  const picture = orderPictureOf(order)
  return (
    <RecordPicture
      source="order"
      recordId={order.id}
      number={label}
      picture={picture.url ? { styleId: '', styleCode: '', styleName: picture.product, fileId: null, small: true } : null}
      styleCount={picture.count}
      held={picture.url ? { url: picture.url, expiresAt: '' } : null}
      size={size}
    />
  )
}

/**
 * The order's life, as the orders sheet draws it (the nine words). owr-s4-10 (P1 bug: a raw "PARTLY_SHIPPED"): any other status code goes
 * through the domain's life words (PARTLY_SHIPPED → Shipped, READY → Ready to ship…); the read sends no shipped pieces, so a partly
 * shipped order shows its life word without the "n of m" note. A code the domain does not know stays as text.
 * owr-s4-20a (look S4 K18, P1 / P8 / P5-a): the chip at the design's size — the `md` StateChip (its 13 px mark), 12 px / 24 px in the
 * office and 13 px / 26 px on the portal, as the department chip beside it (prototype ui.js:30 lifeChip0 → css/v2.css:70 `.chip`, :77
 * `.d-comfortable .chip`; prices-sheet.css `.fw-prs-life`), never the 11 px in-cell `sm` chip. The door says which size.
 */
export function LifeChip({ life, door }: { life: string; door: PricesDoor }) {
  const known = (ORDER_LIFE as readonly string[]).includes(life)
  const answer = known ? null : (lifeOfStatus(life as OrderStatusCode) as ReturnType<typeof lifeOfStatus> | undefined)
  if (!known && !answer) return <span className="fw-prs-muted">{life}</span>
  return (
    <span className="fw-prs-life" data-door={door}>
      {answer ? <StateChip life={answer.life} note={answer.note?.kind === 'PARTLY_SHIPPED' ? null : answer.note} size="md" /> : <StateChip life={life as OrderLife} size="md" />}
    </span>
  )
}

/** "✓ Equal" (emerald) · "≠ € 40" (red; a button when it opens the window). */
export function EqualMark({ state, t, locale, onOpen, title }: { state: { kind: 'equal' } | { kind: 'notEqual'; diff: string }; t: Translate; locale: Locale; onOpen?: () => void; title?: string }) {
  if (state.kind === 'equal') {
    return (
      <Pill tone="success" icon={<Check size={11} aria-hidden />} className="fw-prs-eq">
        {t('eq.equal')}
      </Pill>
    )
  }
  const words = t('eq.notEqual', { diff: euroWords(state.diff, locale) })
  return onOpen ? (
    <button type="button" className="fw-prs-neq" onClick={onOpen} title={title ?? t('eq.open')} aria-label={`${words} — ${t('eq.open')}`}>
      {words}
    </button>
  ) : (
    <span className="fw-prs-neq is-static" title={title}>
      {words}
    </span>
  )
}

// ---- the pinned order column --------------------------------------------------------------------------------------------------

export const IdentityCell = memo(function IdentityCell(params: CellParams) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const { t, locale } = ctx
  if (row.kind === 'T') {
    return (
      <span className="fw-prs-id fw-prs-id-total">
        <BarChart3 size={14} aria-hidden />
        <span>{t('totals.head')}</span>
      </span>
    )
  }
  const order = row.order
  if (row.kind === 'P') {
    const key = orderKey(order)
    const shut = ctx.shut.has(key)
    const name = orderNameOf(order, ctx.door, t, locale) // owr-s4-16: a SENT order on the portal "Your order 7"
    const steps = orderStepsOf(order) // owr-s4-20d (K17)
    const addPiece = mayAddPiece(order, ctx.door, ctx.acts) // owr-s4-21: the "+"; owr-s4-35: also a DRAFT / SENT request (office), a DRAFT (portal)
    const onBin = ctx.onDeleteDraft && mayDeleteDraft(order, ctx.door, ctx.acts) ? ctx.onDeleteDraft : null // owr-s4-23: the draft's bin
    // owr-s4-23 (look S4 K22): the P row's own sizes (prices-sheet.css `.fw-prs-id.fw-prs-id-order`) — the C and totals rows keep theirs
    // owr-s4-26 (look round 5 part 4): `is-act` — the row holds an act ("+" or bin), so its name keeps the act's room (prices-sheet.css)
    return (
      <span className={addPiece || onBin ? 'fw-prs-id fw-prs-id-order is-act' : 'fw-prs-id fw-prs-id-order'}>
        <button type="button" className="fw-prs-chev" onClick={() => ctx.onToggle(key)} aria-expanded={!shut} aria-label={t(shut ? 'id.show' : 'id.hide')}>
          {shut ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        </button>
        <span className="fw-prs-badge">P</span>
        <OrderPicture order={order} label={name} size="log" />
        <Link href={ctx.hrefOf(order)} className="fw-prs-door fw-prs-strong" title={t('id.open')}>
          {name}
        </Link>
        {/* owr-s4-20d (look S4 K17; prototype js/sheet.js:127 `<span class="grow">` + `deptBar(o)`): the ORDER's department bar after
            its name, the ONE part (lib/orders-sheet DeptDots), at the design's size (prices-sheet.css `.fw-prs-id > .fw-osh-dots`); a
            request, or an order the read sends none for, draws none. The phone cards draw none (oplus.js:59). */}
        {(steps.length > 0 || addPiece || onBin) && <span className="fw-prs-grow" aria-hidden />}
        {steps.length > 0 && <DeptDots steps={steps} department={ctx.department} />}
        {/* owr-s4-21 (prototype js/sheet.js:127 `canEditOrder … ibtn('sheetAddLine', o.id, 'plus', 'Add a piece to this order', 'ghost')`,
            css/v2.css:458 `.idc .ibtn{width:26px;height:26px}`, base.css:141 `.ibtn.ghost`): the office's "+" after the name and the bar,
            on a CONFIRMED order (`mayAddPiece`, core.js:496 canEditOrder) — a door to S2's `?tab=lines&add=1` (the order's Lines tab and
            "Add a line" once). owr-s4-35 (full list row 1): also on a DRAFT or SENT request in the office and on a DRAFT at the portal — a
            door to S2's `?draft=<id>&add=1` (each door's own `hrefOf(order, 'add')`). Not on a phone card (oplus.js:59). Its words are its
            name and its tip. */}
        {addPiece && (
          <Button asChild size="sm" variant="quiet" className="icon fw-prs-add">
            <Link href={ctx.hrefOf(order, 'add')} title={t('id.addPiece')} aria-label={t('id.addPiece')}>
              <Plus size={16} aria-hidden />
            </Link>
          </Button>
        )}
        {/* owr-s4-23 (prototype js/sheet.js:127 `o.life === 'draft' && (door === 'portal' || maySell()) ? ibtn('modal', 'bindraft|' + o.id,
            'trash', 'Delete this draft (it was never sent)', 'ghost')`, css/v2.css:458 `.idc .ibtn{width:26px;height:26px}`): the draft's
            bin after the "+" place — a DS quiet icon button (lucide Trash2 16), its words its name and its tip; it ASKS first (the
            design's `bindraft` window), never deletes on its own. A draft only, for who may delete it at this door (`mayDeleteDraft`; the
            office: the row's own `mayDiscard` — a draft the customer started has no office bin, never one that fails). */}
        {onBin && (
          <Button size="sm" variant="quiet" className="icon fw-prs-bin" title={t(`del.bin.${ctx.door}`)} aria-label={t(`del.bin.${ctx.door}`)} onClick={() => onBin(order)}>
            <Trash2 size={16} aria-hidden />
          </Button>
        )}
      </span>
    )
  }
  const line = row.line
  if (!line) return null
  const no = pieceNoOf(order, line)
  return (
    <span className="fw-prs-id fw-prs-id-line">
      <span className="fw-prs-badge is-line">C</span>
      {line.mockup && ctx.onOpenMockup ? (
        <button type="button" className="fw-prs-mockup" aria-label={t('id.openMockup', { seq: no })} title={t('id.openMockup', { seq: no })} onClick={(event) => ctx.onOpenMockup?.(line.mockup!, event.currentTarget)}>
          <StoreThumbnail src={line.picture?.url ?? null} alt="" hoverPreview={false} />
        </button>
      ) : (
        <StoreThumbnail src={line.picture?.url ?? null} alt={t('id.picture', { seq: no })} hoverPreview={false} />
      )}
      {muted(t('id.piece', { seq: no, count: order.lines.length }))}
    </span>
  )
})

// ---- one cell of a data column --------------------------------------------------------------------------------------------------

export const ValueCell = memo(function ValueCell(params: CellParams & { readonly sheetColumn: PriceColumn }) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const column = params.sheetColumn
  if (row.kind === 'T') return <TotalsCell column={column} ctx={ctx} />
  if (row.kind === 'P') return <OrderCell column={column} order={row.order} ctx={ctx} />
  return row.line ? <LineCell column={column} order={row.order} line={row.line} ctx={ctx} /> : null
})

function OrderCell({ column, order, ctx }: { column: PriceColumn; order: PriceOrder; ctx: PricesContext }) {
  const { t, locale } = ctx
  switch (column) {
    case 'what':
      return order.subject.trim() ? <span className="fw-prs-strong fw-prs-ell">{order.subject}</span> : <span className="fw-prs-ph">{t('cell.noSubject')}</span>
    case 'customer':
      return order.customer ? (
        <span className="fw-prs-ell">
          {order.customer.name} <span className="fw-prs-code">{order.customer.code}</span>
        </span>
      ) : (
        dash()
      )
    case 'pieces':
      return <b className="fw-prs-num">{order.totals.pieces}</b>
    case 'where':
      return (
        <WhereDoor href={ctx.hrefOf(order, 'open')} label={t('id.open')}>
          <LifeChip life={order.life} door={ctx.door} />
        </WhereDoor>
      )
    case 'ownTotal':
      return order.totals.own === null ? dash() : <b className="fw-prs-num">{euroWords(order.totals.own, locale)}</b>
    case 'factoryTotal':
      return order.totals.factory === null ? dash() : <b className="fw-prs-num">{euroWords(order.totals.factory, locale)}</b>
    case 'equal': {
      const state = orderEqualOf(order)
      if (state.kind === 'none') return dash()
      if (state.kind === 'equal') return <EqualMark state={state} t={t} locale={locale} />
      if (state.kind === 'partly') return muted(t('eq.partly', { count: state.open }))
      return <span className="fw-prs-neq is-static">{t('eq.someOf', { unequal: state.unequal, compared: state.compared })}</span>
    }
    default:
      return null
  }
}

/** What the act column reads when a row draws: the door, its words, who may do which act, its addresses and its in-place acts. */
export type ActsContext = Pick<PricesContext, 't' | 'door' | 'acts' | 'hrefOf' | 'onRowAct'>

/**
 * N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the act column is the design system's
 * actionsColumn — last, pinned right, as wide as its widest row's buttons (was a data column of 84 px, not pinned, that cut "Apri ›",
 * "✓ Conferma" and "✈ Invia… ✕"). An order's P row offers the verbs its cell drew (prototype sheetCell 'act'): "Send…" on the customer's
 * draft, "Confirm" on the office's draft or sent order (blue), else "Open ›"; then the customer's "x" (Withdraw / Ask to cancel), named by
 * its words. owr-s4-f7 (PORTAL H11; prototype sheet.js:91-92): where the page acts in place (`onRowAct`, the portal), Send… and the "x" act
 * here, as S2's Orders sheet; else (Confirm, Open, the office) each is the order page's door. A piece and the totals: none. `actsOf` is read
 * when a row draws, so the sheet's columns do not rebuild for a new right or a new in-place act.
 */
export function actColumnOf(actsOf: () => ActsContext): ColDef<GridRow> {
  return actionsColumn<GridRow>({
    primary: (row): RowVerbs<GridRow> => {
      if (row.kind !== 'P') return []
      const { order } = row
      const { t, door, acts, hrefOf, onRowAct } = actsOf()
      const main = mainActOf(order, door, acts)
      const side = sideActOf(order, door, acts)
      const first: RowVerb<GridRow> =
        main === 'open'
          ? {
              id: 'open',
              label: (
                <>
                  {t('act.open')}
                  <ChevronRight size={14} aria-hidden />
                </>
              ),
              href: () => hrefOf(order, 'open'),
            }
          : {
              id: main,
              label: (
                <>
                  {main === 'send' ? <Send size={14} aria-hidden /> : <Check size={14} aria-hidden />}
                  {t(`act.${main}`)}
                </>
              ),
              tone: 'primary',
              ...(main === 'send' && onRowAct ? { onClick: () => onRowAct(order, 'send') } : { href: () => hrefOf(order, main) }),
            }
      if (!side) return [first]
      return [first, { id: side, label: <X size={14} aria-hidden />, ariaLabel: () => t(`act.${side}`), ...(onRowAct ? { onClick: () => onRowAct(order, side) } : { href: () => hrefOf(order, side) }) }]
    },
  })
}

function LineCell({ column, order, line, ctx }: { column: PriceColumn; order: PriceOrder; line: PriceLine; ctx: PricesContext }) {
  const { t, locale, door } = ctx
  switch (column) {
    case 'what':
      return (
        <span className="fw-prs-ell">
          {t('cell.piece', { product: line.product, seq: pieceNoOf(order, line) })}
          {line.material ? <span className="fw-prs-muted"> · {line.material}</span> : null}
        </span>
      )
    case 'pieces':
      return <span className="fw-prs-num">{line.pieces}</span>
    case 'where': {
      const no = lineDepartmentOf(line)
      const dept = no === null ? null : ctx.department(no)
      // owr-s4-f6 (row 17; prototype sheet.js:105): the line's slowest basket; a "Status" customer (the read sends none) reads the order's life
      if (!dept)
        return door === 'portal' && order.kind === 'ORDER' ? (
          <WhereDoor href={ctx.hrefOf(order, 'where')} label={t('id.open')}>
            <LifeChip life={order.life} door={door} />
          </WhereDoor>
        ) : (
          dash()
        )
      // owr-s4-21 (look S4 round 5 P8): the chip in the door's own size — office 12 px / 24 px, portal 13 px / 26 px (prices-sheet.css
      // `.fw-prs-dept`), as the P row's state chip (`LifeChip`); owr-s4-f6: the office's red problem flag beside it
      return (
        <WhereDoor href={ctx.hrefOf(order, 'where')} label={t('id.open')}>
          <span className="fw-prs-dept" data-door={door}>
            <DeptChip dept={dept} />
            {door === 'office' && lineProblemOf(line) ? <CircleAlert size={14} className="fw-prs-problem" role="img" aria-label={t('where.problem')} /> : null}
          </span>
        </WhereDoor>
      )
    }
    case 'ownPrice':
      if (line.own.price !== null) return <span className="fw-prs-num">{euroWords(line.own.price, locale)}</span>
      return mayTypeOwn(door, line) ? <span className="fw-prs-ph">{t('cell.typeOwn')}</span> : dash()
    case 'ownTotal':
      return line.own.total === null ? dash() : <span className="fw-prs-num">{euroWords(line.own.total, locale)}</span>
    case 'equal': {
      const state = equalOf(line)
      if (state.kind === 'none') return dash()
      return <EqualMark state={state} t={t} locale={locale} onOpen={state.kind === 'notEqual' ? () => ctx.onEqual(order, line) : undefined} />
    }
    case 'factoryPrice':
      return <FactoryPrice order={order} line={line} ctx={ctx} />
    case 'factoryTotal':
      return line.factory.total === null ? dash() : <span className="fw-prs-num">{euroWords(line.factory.total, locale)}</span>
    default:
      return null
  }
}

/** The factory price: portal lock + tag + price ("Not priced yet"); office the undo arrow, the tag, the price ("Type our price"). */
function FactoryPrice({ order, line, ctx }: { order: PriceOrder; line: PriceLine; ctx: PricesContext }) {
  const { t, locale, door } = ctx
  const tag = factoryTagOf(line, door)
  const tagParams = tag?.tipParams?.price ? { price: euroWords(tag.tipParams.price, locale) } : tag?.tipParams
  const listTip = listTipOf(line)
  // A private customer: our price is without VAT, the tip says what they pay.
  const paid = paidWithVat(line.factory.price, order.vatOnTop, 'EUR', locale)
  const tips = [listTip ? t(listTip) : null, paid ? t('cell.withVat', { price: paid }) : null].filter((words) => words !== null).join(' · ')
  return (
    <span className="fw-prs-fprice">
      {door === 'portal' && <Lock size={12} aria-hidden className="fw-prs-lockmark" />}
      {mayBack(door, line, ctx.mayPrice) && (
        <button type="button" className="fw-prs-back" onClick={() => ctx.onBack(order, line)} title={t('cell.back', { price: euroWords(line.factory.agreed, locale) })} aria-label={t('cell.back', { price: euroWords(line.factory.agreed, locale) })}>
          <Undo2 size={12} aria-hidden />
        </button>
      )}
      {tag && (
        <span className={`fw-prs-tag${tag.apart ? ' is-apart' : ''}`} title={t(tag.tip, tagParams)}>
          {t(tag.key)}
        </span>
      )}
      {line.factory.price === null ? (
        door === 'office' && mayTypeOurs(door, ctx.mayPrice) ? <span className="fw-prs-ph">{t('cell.typeOurs')}</span> : muted(t('cell.notPriced'))
      ) : (
        <span className="fw-prs-num" title={tips || undefined}>
          {euroWords(line.factory.price, locale)}
          {paid ? <span className="fw-prs-vat"> {t('cell.noVat')}</span> : null}
        </span>
      )}
    </span>
  )
}

function TotalsCell({ column, ctx }: { column: PriceColumn; ctx: PricesContext }) {
  const { t, locale, totals } = ctx
  switch (column) {
    case 'what':
      return <span className="fw-prs-strong">{t(totals.selected ? 'totals.selected' : 'totals.all', { count: totals.orders })}</span>
    case 'pieces':
      return <b className="fw-prs-num">{totals.pieces}</b>
    case 'ownTotal':
      return totals.own === null ? null : <b className="fw-prs-num">{euroWords(totals.own, locale)}</b>
    case 'factoryTotal':
      return totals.factory === null ? null : <b className="fw-prs-num">{euroWords(totals.factory, locale)}</b>
    case 'equal':
      if (totals.unequal > 0) return <EqualMark state={{ kind: 'notEqual', diff: absAmount(totals.diff) ?? '0.00' }} t={t} locale={locale} title={t('totals.unequal', { count: totals.unequal })} />
      return totals.compared > 0 ? <EqualMark state={{ kind: 'equal' }} t={t} locale={locale} /> : null
    default:
      return null
  }
}
