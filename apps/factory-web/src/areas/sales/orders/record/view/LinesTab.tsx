'use client'

import { useEffect } from 'react'
import { Banner, Card, EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { Order } from '../../api'
import { amendHeld, cellFloorsOf } from '../../daily-model'
import { frozenCells } from '../../depth/model'
import type { Phrase } from '../../model'
import { rowAnchor } from '../dock/discuss'
import { readOf } from '../overview/model'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
// ---- F-OL-02 (Order LINES lane): the tab — one table per style, change in place, the ONE line ⋯ ----
import { draftHoldsOf, EMPTY_DRAFT, holdPhrase } from '../lines-draft'
import { designTotalsOf, headOf, linesReaderOf, orderTotalOf, ownDatesOf, styleCardsOf, taxBasisOf, totalsOf } from '../lines-table'
import { useLineMenu } from './LineMenu'
import { LinesHead, ADD_STYLE_ID } from './lines/LinesHead'
import { lineNameOf, StyleTable, type LinesCtx, type LinesOwn } from './lines/StyleTable'
import { ChargesBlock, DesignTotals, TotalsBlock } from './lines/LinesMoney' // owr-s2-16: DesignTotals
import { LinesFoot } from './lines/LinesLook' // owb-of-lm4: Charges | Totals, the design's cards
import { SaveBar } from './lines/SaveBar' // F-OL-03
import { ReviewSave } from './lines/ReviewSave' // F-OL-03
import { AddColourDialog } from './lines/AddColourDialog' // F-OL-04
import { AddLineDialog } from './lines/AddLineDialog' // owr-s2-f2b (finish row 6): the prototype's Add a line window
import { addLineHeldOf, addLineShown, styleIdOf, type AddLineState } from '../add-line' // owr-s2-f2b W7 · owr-s2-addline: the window's props neutral
import { haveLinesOf, type LinesDraft } from '../lines-draft' // owr-s2-addline: what holds "Add the line" (F2b's rule, here now)
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // owr-s2-addline
import { orderTitleWith } from '../../../../../lib/order-cells/order-title' // owr-s2-addline: P's "number · subject" (the ONE rule)
import type { LinesTabActions } from '../lines-tab-model' // owr-s2-addline
import { useFlowWords } from '../flow-words' // owr-s2-f2b: "Add a line"
import './lines/lines.css'
import { OrderLinesTable, ownColumnsOfRecord, useLinesWords } from '../../../../../lib/order-lines' // owb-of6 step 0: S1's ONE lines table (its read face here); owr-s2-f2a: + the own columns
import { oneTableModeOf, orderLineRowsOf } from '../lines-one/adapter'
import { Lock } from 'lucide-react' // owr-s4-f7 (row 22): the designer's lock line

/**
 * F-OL-02 (Order LINES lane, plan v2 §1; 10-design-tab; replaces F-SA-231's view mode) — Lines, the commercial truth, changed in
 * place: the head ("17 pieces · 3 lines · 1 charge · Ready by … ✎", the order total for price readers, Add a style, the tab ⋯), one
 * card per style with ONE native table (thin DS boxes for who changes lines, plain numbers for everyone else; marks "was 3", New,
 * struck + Put back; floors "min 3" only where cut or shipped binds; the company lock said before typing), the notes folded under
 * each row, the charges read-only, the totals in plain words. Sales sees no money anywhere and one line why; Read-only and Warehouse
 * see no button and no ⋯. What is typed waits in the draft (use-lines-draft.ts) for the save bar. Fetches nothing.
 */
export function LinesTab({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  return <LinesView order={order} model={model} actions={actions} />
}

function LinesView({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-f2b
  const tab = model.linesTab ?? null
  const draft = tab?.draft ?? EMPTY_DRAFT
  const reader = linesReaderOf(model.can)
  // Held by the order's state (shipped, closed, waiting: today's words); the right is the reader's (no boxes without it).
  const held = amendHeld(order, model.can)
  const busy = model.busy || !!tab?.saving
  const boxes = reader.writes && held === null && !busy
  const menu = useLineMenu(order, model, actions)
  const linesWords = useLinesWords() // owr-s2-f2a: a reader's own column cells read (the table's own words)
  const styles = tab?.styles ?? {}
  const cards = styleCardsOf(order, draft, styles, { byMaterial: !!model.flow }) // owr-s2-16b: one card per product and material (the design)
  const basis = taxBasisOf(order)
  // F-OL-09: the server's figures of THIS draft once its preview answered; until then the client estimate.
  const figures = tab?.figures ?? null
  const totals = totalsOf(order, draft, cards, figures)
  const ctx: LinesCtx = {
    order,
    model,
    actions,
    draft,
    reader,
    boxes,
    // owr-s4-f7 (OFFICE-ORDERS row 24; P rec.js:379 the columns: no Ready by): the design face draws no Ready by column — a line's own day
    // is on Production's dates and in the line's ⋯ "Ready-by date…".
    readyBy: !model.flow && ownDatesOf(order),
    floors: cellFloorsOf(readOf(model.production)?.lines ?? []),
    freeze: model.depth?.freeze?.value ?? null,
    menu,
    clashes: tab?.clashes ?? [],
    moved: tab?.moved?.lineIds ?? [],
    styles,
    basis,
    colleague: tab?.moved?.by ?? null,
    figures,
    own: ownOfLines(order, actions, linesWords.t('office.mode.confirmed')), // owr-s2-f2a (finish row 5)
  }
  // F-OL-03: what holds "Review and save…", in order, said for its cell (a size locked for good never changes).
  const lockedForGood = frozenCells(ctx.freeze).filter((cell) => cell.state === 'BLOCKED').map((cell) => ({ lineId: cell.lineId, size: cell.size }))
  const holds = draftHoldsOf(draft, order, { floors: ctx.floors, clashes: ctx.clashes.length, lockedForGood, unlisted: tab?.unlisted })
  const say = (phrase: Phrase) => t(phrase.key, phrase.params)
  // F-OL-04: n (not while typing, not inside a window) focuses "Add a style" (who changes lines).
  useEffect(() => {
    if (!reader.writes) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
      const button = document.getElementById(ADD_STYLE_ID)
      if (!button) return
      event.preventDefault()
      button.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reader.writes])
  const addColourCard = tab?.addColour ? cards.find((card) => card.styleId === tab.addColour!.styleId) : undefined
  // owr-s2-9w G3: "Add a charge" (null: not live yet — today's Charges card, unchanged).
  const addCharge = model.addCharge ?? null
  // ---- owb-of6 step 0 (of5 step 3; the seam S1 po3 → S2): the read face of Lines is S1's ONE lines table — after shipping ("It left the
  // factory. A change now is a return.") and for a reader who may not change lines (the designer reads); no price on it for anybody (its
  // `prices` null). Who may change a confirmed order keeps today's editor: the save bar and Review and save with its ONE tick.
  const oneMode = oneTableModeOf(order, reader.writes)
  if (oneMode) {
    return (
      <div className="fw-lt">
        <LinesHead order={order} model={model} actions={actions} head={headOf(order, draft)} total={orderTotalOf(totals)} net={designTotalsOf(order, totals).total} basis={basis} reader={reader} held={held} busy={busy} />
        {/* owr-s4-f7 (OFFICE-ORDERS row 22; P rec.js:327 `why`, :386 the `lock` line): the designer reads the lines — the design's info line
            with its lock (a shipped order keeps the table's own words). */}
        {model.flow && model.can.viewOwn && oneMode === 'confirmed' ? <Banner tone="info" icon={<Lock size={16} aria-hidden />} title={f('lm.lines.designerReads')} /> : null}
        <Card padded>
          <OrderLinesTable model={{ rows: orderLineRowsOf(order), mode: oneMode, columns: ownColumnsOfRecord(order.ownColumns) /* owr-s2-f2a (finish row 5; P rec.js:372) */, styles: [], kinds: [], prices: null, pending: false, removed: [], writeHeld: oneMode === 'confirmed' ? linesWords.t('office.mode.confirmed') : null /* owr-s2-f2a: a reader's own values read, never an input */, saving: [], columnsDoor: false, door: 'office' }} />
        </Card>
        {model.flow ? (
          <LinesFoot order={order} pieces={headOf(order, draft).pieces} prices={reader.prices} readOnly charges={<ChargesBlock order={order} reader={reader} bare fromQuote={!addCharge} />} totals={cards.length > 0 ? <DesignTotals order={order} rows={totals} pieces={headOf(order, draft).pieces} /> /* owr-s2-16: the design's four facts */ : null} addCharge={addCharge} addActions={actions?.addCharge} />
        ) : (
          <>
            <ChargesBlock order={order} reader={reader} />
            {reader.prices && cards.length > 0 && <TotalsBlock order={order} rows={totals} basis={basis} />}
          </>
        )}
      </div>
    )
  }
  // ---- end owb-of6
  return (
    <div className="fw-lt">
      <LinesHead order={order} model={model} actions={actions} head={headOf(order, draft)} total={orderTotalOf(totals)} net={designTotalsOf(order, totals).total} basis={basis} reader={reader} held={held} busy={busy} />
      <LinesNotices order={order} model={model} actions={actions} />
      {model.production?.status === 'failed' && reader.writes && <p className="fw-lt-quiet">{t('lines.floorsUnread')}</p>}
      {cards.length === 0 ? (
        <Card padded>
          <EmptyState
            title={t('lines.empty')}
            description={t('lines.emptyHint')}
            action={
              boxes && addLineShown(order, model.can) /* owr-s2-f2b W7 */ ? (
                <Button size="sm" variant="primary" onClick={() => actions?.linesTab?.onAddLineOpen?.()}>
                  {f('lm.lines.add')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        cards.map((card, index) => <StyleTable key={card.key} card={card} first={index === 0} ctx={ctx} />)
      )}
      {/* owb-of-lm4 (LOOK MATCH; prototype rec.js linesTab): on the real page the two cards under the lines, side by side — Charges | Totals. */}
      {model.flow ? (
        <LinesFoot order={order} pieces={headOf(order, draft).pieces} prices={reader.prices} charges={<ChargesBlock order={order} reader={reader} bare fromQuote={!addCharge} />} totals={cards.length > 0 ? <DesignTotals order={order} rows={totals} pieces={headOf(order, draft).pieces} /> /* owr-s2-16: the design's four facts */ : null} addCharge={addCharge} addActions={actions?.addCharge} />
      ) : (
        <>
          <ChargesBlock order={order} reader={reader} />
          {reader.prices && cards.length > 0 && <TotalsBlock order={order} rows={totals} basis={basis} />}
        </>
      )}
      {/* ---- F-OL-03: the save bar (only while the draft holds a change), the ONE Review window ---- */}
      {tab && reader.writes && <SaveBar order={order} draft={draft} canUndo={tab.canUndo} held={busy ? t('held.busy') : holds[0] ? say(holdPhrase(holds[0], (key) => lineNameOf(order, draft, key))) : null} saving={tab.saving} actions={actions?.linesTab} />}
      {/* ---- F-OL-04: Add a style (the order's own search), + Add a colour ---- */}
      {tab?.addLine && <ConfirmedAddLine order={order} subject={model.flow?.subject ?? null} draft={draft} state={tab.addLine} seesPrices={reader.prices} actions={actions?.linesTab} />}
      {addColourCard && <AddColourDialog card={addColourCard} style={styles[addColourCard.styleId]} actions={actions?.linesTab} />}
      {/* owr-s2-42 item 4: the design's ONE window (the orders sheet hosts it too); its head names the order's subject (the band's). */}
      {tab?.review && <ReviewSave order={order} subject={model.flow?.subject ?? null} draft={draft} review={tab.review} seesPrices={reader.prices} freeze={ctx.freeze} floors={ctx.floors} saving={busy} actions={actions?.linesTab} />}
    </div>
  )
}

/**
 * owr-s2-addline (plan-S2-addline, the lead's Q4): the confirmed order's "Add a line" on the ONE window — F2b's state and acts mapped onto
 * its neutral props, as before: what holds "Add the line" (addLineHeldOf), a read refused in today's words; the subtitle is P's "number ·
 * subject" (oplus.js:113 `officeNo(o) · o.subject`, the ONE rule orderTitleWith; was the customer).
 */
export function ConfirmedAddLine({ order, subject, draft, state, seesPrices, actions }: { order: Order; subject: string | null; draft: LinesDraft; state: AddLineState; seesPrices: boolean; actions?: LinesTabActions }) {
  const t = useT('orders')
  const f = useFlowWords()
  const held = addLineHeldOf(state, { have: haveLinesOf(order, draft), seesPrices, customer: order.party ? customerNameOf(order.party) : '' })
  return (
    <AddLineDialog
      subtitle={orderTitleWith(order.number, subject, f('owr.band.newOrder'))}
      state={state}
      held={held ? f(held.key, held.params) : null}
      refused={state.problem ? t(state.problem.key, state.problem.params) : null}
      actions={{ onClose: () => actions?.onAddLineClose?.(), onPick: (model) => actions?.onAddLinePick?.(styleIdOf(model)), onField: (field, value) => actions?.onAddLineField?.(field, value), onAdd: () => actions?.onAddLineAdd?.() }}
    />
  )
}

/** F-OL-03: another person saved while I had changes — who, when, which lines moved; Show scrolls to the first; and a failed ask. */
function LinesNotices({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const tab = model.linesTab ?? null
  if (!tab) return null
  const moved = tab.moved
  const name = (lineId: string) => {
    const line = order.lines.find((entry) => entry.id === lineId)
    return line ? t('save.lineName', { seq: line.seq, colour: lineNameOf(order, tab.draft, lineId) }) : null
  }
  return (
    <>
      {moved && (
        <Banner
          tone="info"
          title={moved.lineIds.length > 0 ? t('save.moved', { name: moved.by ?? t('dates.someone'), time: formatTime(moved.at, { locale }), lines: moved.lineIds.map(name).filter(Boolean).join(', ') }) : t('save.movedNone', { name: moved.by ?? t('dates.someone'), time: formatTime(moved.at, { locale }) })}
          action={
            moved.lineIds.length > 0 ? (
              <Button size="sm" variant="quiet" onClick={() => document.getElementById(rowAnchor('SalesOrderLine', moved.lineIds[0]!))?.scrollIntoView({ block: 'center' })}>
                {t('save.show')}
              </Button>
            ) : undefined
          }
          onDismiss={() => actions?.linesTab?.onMovedDismiss?.()}
        >
          {moved.gone.length > 0 ? t('save.gone', { count: moved.gone.length }) : undefined}
        </Banner>
      )}
      {tab.askFailed && (
        <Banner
          tone="warning"
          title={t('save.askFailed', { customer: order.party?.legalName ?? '' })}
          action={
            <Button size="sm" heldReason={tab.askAgainBusy ? t('held.busy') : null} onClick={() => actions?.linesTab?.onAskAgain?.()}>
              {t('save.askAgain')}
            </Button>
          }
          onDismiss={() => actions?.linesTab?.onAskDismiss?.()}
        />
      )}
    </>
  )
}
// ---- end F-OL-02

/**
 * owr-s2-f2a (finish row 5; prototype rec.js:372): the customer's own columns for the editor's cards — none on the order: none drawn.
 * Who may change them (the page's `ownColumns` acts: orders.manage, until the order left the factory) saves a value at once; anyone
 * else reads it as words.
 */
function ownOfLines(order: Order, actions: OrderRecordActions | undefined, readWords: string): LinesOwn | undefined {
  const columns = ownColumnsOfRecord(order.ownColumns)
  if (columns.length === 0) return undefined
  const acts = actions?.ownColumns
  return {
    columns,
    rows: new Map(orderLineRowsOf(order).map((row) => [row.id, row])),
    held: acts ? null : readWords,
    ...(acts ? { actions: { onOwnValue: acts.onOwnValue, onRefused: acts.onRefused } } : {}),
  }
}
