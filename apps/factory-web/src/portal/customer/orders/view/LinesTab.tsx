'use client'

import { useState } from 'react'
import { BarChart3, Columns3, Info, List, Shirt, Tag } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'
import { OrderLinesTable, ownColumnsOfRecord } from '../../../../lib/order-lines'
import { sizesFromText } from '../../../../lib/orders-sheet/rows' // owr-s2-31: the ONE reading of a typed size run (both doors)
import { ownPriceOf } from '../../neworder/model' // owr-s2-31: the ONE reading of a typed own price
import type { OrderRecord } from '../api'
import { countedLinesOf, shownLinesOf } from '../model'
import { linesModeOf, NO_ASKS, orderLinePricesOf, orderLineRowsOf } from '../order-lines'
import { chargesOf, lineGroupsOf, linesAnswerOf } from '../overview/look'
import { useOrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { AnswerLine, Flow, Row, Section } from './sections'
import { AskBar } from './ReviewAskWindow'
import { KeyValues } from './overview/LookCards'
import './overview/look.css' // owb-po-lm3

/**
 * owb-po6.1 (plan § 5j; the ONE lines table, web A's: mounted, never edited) + owb-po-lm3 (LOOK MATCH, design `rec.js linesTab()`) —
 * Order › Lines as the prototype draws it: ONE answer band ("3 pieces · 3 lines · 0 charges · promised … · total …") with "Add a
 * column…" and the chip "After Confirm a change is an ask"; ONE card per product + material, its head ONE line (the product, its
 * material or "Material: not decided", its pieces) holding A's table for those lines; then Charges and Totals side by side. After Confirm typing a line's pieces
 * makes an ASK (nothing changes before the factory answers): the save bar says how many wait, with Undo · Discard · Review and ask….
 * Money only for a price holder.
 * owr-s2-31 (look round 5 M-109; P/rec.js linesTab `cell()`, `totals` kv): on a confirmed order Sizes, Material and Your price are the
 * design's fields (the ONE table's opt-in `confirmedFields`: the office's order page does not pass it) — a size run typed and another
 * material picked are asks with the pieces (Review and ask…), the customer's own price is saved at once (her price check); a typed
 * value that does not read says why under its line. Totals two by two: PIECES | LINES / CHARGES | TOTAL.
 */
export function LinesTab({ model, record, actions }: { model: OrderRecordViewModel; record: OrderRecord; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const { t } = words
  const money = record.seesPrices
  const currency = record.order.currency
  const rows = orderLineRowsOf(record, model.lineRules ?? null)
  const mode = linesModeOf(record.order.status)
  const asks = model.lineAsks ?? NO_ASKS
  // owr-s2-31: a typed value that does not read — said under its line until the next good one (line id → words).
  const [refused, setRefused] = useState<Readonly<Record<string, string>>>({})
  const refuse = (rowId: string, said: string | null) =>
    setRefused((current) => {
      const { [rowId]: _was, ...rest } = current
      return said === null ? rest : { ...rest, [rowId]: said }
    })
  // owr-s2-31 (P/rec.js linesTab `may.yprice`): Your price — the customer's own unit price (her price check); typed by who may give it.
  const check = model.priceCheck?.state === 'ready' ? model.priceCheck.check : null
  // The decimal as a person types it ("480", "18.5"), never the read's six places ("480.000000"); the table writes it as money.
  const typedOf = (unit: string | null): string | null => {
    const value = unit === null ? Number.NaN : Number(unit)
    return unit === null ? null : Number.isFinite(value) ? String(value) : unit
  }
  const ownPrices = check ? { edit: mode === 'confirmed' && model.priceCheck?.access === 'write' && model.priceCheck.held === null, byLine: Object.fromEntries(check.lines.map((line) => [line.lineId, typedOf(line.row?.unitPrice ?? null)])) } : null
  const asked = asks.order.length
  const columns = ownColumnsOfRecord(record.ownColumns)
  const groups = lineGroupsOf(record.lines, words)
  const answer = linesAnswerOf(record, words)
  const charges = chargesOf(record.lines)
  const pieces = countedLinesOf(record.lines).reduce((sum, line) => sum + line.quantity, 0)
  const linesTotal = money ? shownLinesOf(record.lines).reduce((sum, line) => sum + (typeof line.netAmount === 'number' ? line.netAmount : 0), 0) : null
  const chargesTotal = money ? charges.reduce((sum, charge) => sum + (charge.amount ?? 0), 0) : null
  const table = (ids: ReadonlySet<string>) => (
    <OrderLinesTable
      model={{
        rows: rows.filter((row) => ids.has(row.id)),
        mode,
        columns,
        styles: [],
        kinds: [],
        prices: orderLinePricesOf(record, ownPrices),
        pending: false,
        removed: [],
        // Asking is the band's right too: who may not ask reads the lines, with why.
        writeHeld: mode === 'confirmed' ? model.changeHeld : null,
        saving: [],
        columnsDoor: false,
        door: 'portal',
        // owb-po-lm2b: the order page's column order — Line · Sizes · Pieces · Material · Factory price · Line total · Your price.
        layout: 'record',
        stack: 'least', // owr-s2-17 (S1's look round, 974 px): one card a line below the columns' least widths — never cut at the right
        asked: asks.pieces, // owr-s2-12 step 6 (walk 49): the asked pieces stay in their cell, marked orange
        // owr-s2-31 (look M-109): Sizes, Material and Your price as the design's fields on a confirmed order; the asked ones in orange.
        confirmedFields: true,
        designFace: true, // owr-s2-36 (look round 6 M-109): the design's Lines face ("€ 560 agreed")
        askedSizes: asks.sizes ?? {},
        askedMaterials: Object.fromEntries(Object.entries(asks.materials ?? {}).map(([lineId, material]) => [lineId, material.id])),
        refusals: refused,
      }}
      actions={{
        onAsk: (rowId, field, value) => {
          if (field === 'pieces') {
            refuse(rowId, null)
            actions?.onLineAsk?.(rowId, value)
          } else if (field === 'sizes') {
            // a run that does not read as sizes ("50 × 2 · 52 × 3") is said under its line; nothing is asked
            const typed = sizesFromText(value)
            if (value !== '' && (typed === null || typed.length === 0)) return refuse(rowId, t('lines.sizesRefused'))
            refuse(rowId, null)
            actions?.onLineSizesAsk?.(rowId, value)
          } else if (field === 'material') actions?.onLineMaterialAsk?.(rowId, value)
        },
        onRefused: (rowId, said) => refuse(rowId, said),
        onPrice: (rowId, text) => {
          if ('problem' in ownPriceOf(text)) return refuse(rowId, t('priceCheck.problem'))
          refuse(rowId, null)
          actions?.onLinePrice?.(rowId, text)
        },
        onOwnValue: (rowId, columnId, value, version) => actions?.onOwnValue?.(rowId, columnId, value, version),
        // owr-s2-19 step 2 (P/rec.js:370 "Open the mockup of line N"): the line's own design file (its `mockup.fileId`) in the ONE viewer.
        ...(actions?.onMockupBig
          ? {
              onOpenBig: (rowId: string, returnTo: HTMLElement | null) => {
                const mockup = record.lines.find((line) => line.id === rowId)?.mockup
                if (mockup?.fileId) actions?.onMockupBig?.({ fileId: mockup.fileId, name: mockup.name }, returnTo)
              },
            }
          : {}),
      }}
    />
  )
  return (
    <div className="fw-pord-tab is-lm">
      <AnswerLine
        icon={<List size={16} aria-hidden />}
        tone="orange"
        doors={
          <>
            {actions?.onColumns && mode !== 'shipped' ? (
              <Button size="sm" variant="secondary" onClick={actions.onColumns}>
                <Columns3 size={14} aria-hidden /> {columns.length > 0 ? t('look.lines.columnsN', { count: columns.length }) : t('look.lines.addColumn')}
              </Button>
            ) : null}
            {mode === 'confirmed' && model.changeHeld === null ? (
              <Pill tone="info">
                <Info size={12} aria-hidden /> {t('look.lines.afterConfirm')}
              </Pill>
            ) : null}
          </>
        }
      >
        <strong>{answer.pieces}</strong> · {answer.rest}
        {answer.promised ? (
          <>
            {' · '}
            {t('look.lines.promised')} <strong>{answer.promised}</strong>
          </>
        ) : null}
        {answer.total ? (
          <>
            {' · '}
            {t('look.lines.total')} <strong>{answer.total}</strong>
          </>
        ) : null}
        .
      </AnswerLine>
      {groups.map((group, index) => (
        <Section
          key={group.key}
          id={`line-group-${index + 1}`}
          title={group.product}
          icon={<Shirt size={16} aria-hidden />}
          tone="orange"
          // owb-po-lm6b (look S1 row 4; design head "Race suit [Kangaroo] 1 piece"): ONE line — the title, the material tag, the pieces in
          // the head's count chip. The kit's head has no slot for them: the answer line joins the head's line (look.css).
          answer={
            <>
              {group.material ? <span className="fw-plk-szb">{group.material}</span> : <Pill tone="warning">{t('look.lines.materialOpen')}</Pill>}{' '}
              <span className="fw-pord-sec-n">{t('look.lines.pieces', { count: group.pieces })}</span>
            </>
          }
        >
          {table(new Set(group.lines.map((line) => line.id)))}
        </Section>
      ))}
      {asked > 0 ? (
        // owr-s2-12 step 6 (walk 49; moved on purpose: the DS edit bar "1 change not asked yet · Undo · Save with ⌘S"): the dark bar.
        <AskBar count={asked} held={model.changeHeld} onUndo={() => actions?.onUndoAsk?.()} onDiscard={() => actions?.onDiscardAsks?.()} onReview={() => actions?.onReviewAsks?.()} />
      ) : null}
      {model.options /* B-W2b-374: the lines' options and artwork (drawn only when a line has some) */}
      <Flow>
        <Section
          id="charges"
          wide={false}
          title={t('look.charges.title')}
          icon={<Tag size={16} aria-hidden />}
          tone="slate"
          count={charges.length}
          info={t('look.charges.info')}
          answer={charges.length === 0 ? t('look.charges.none') : undefined}
        >
          {charges.length > 0
            ? charges.map((charge) => (
                <Row key={charge.id} icon={<Tag size={16} aria-hidden />} end={money ? <strong>{words.money(charge.amount, currency)}</strong> : undefined}>
                  {charge.label}
                </Row>
              ))
            : null}
        </Section>
        <Section
          id="totals"
          wide={false}
          title={t('look.totals.title')}
          icon={<BarChart3 size={16} aria-hidden />}
          tone="emerald"
          info={t('look.totals.info')}
          answer={
            money ? undefined : (
              <>
                <strong>{t('look.lines.pieces', { count: pieces })}</strong>. {t('look.totals.noPrices')}
              </>
            )
          }
        >
          {money ? (
            <KeyValues
              two // owr-s2-31 (look M-109; P/rec.js linesTab Totals `kv` in a half-width card): two by two, never three in a row
              rows={[
                [t('look.totals.pieces'), String(pieces)],
                [t('look.totals.lines'), words.money(linesTotal, currency)],
                [t('look.totals.charges'), words.money(chargesTotal, currency)],
                // owr-s2-17 (look M-49 / M-109; P/rec.js linesTab `totals`): Pieces · Lines · Charges · Total — the sum of the lines and the
                // charges, as the design (no VAT line: Money says what is paid with VAT).
                [t('look.totals.total'), <strong key="total">{words.money(linesTotal !== null && chargesTotal !== null ? linesTotal + chargesTotal : null, currency)}</strong>],
              ]}
            />
          ) : null}
        </Section>
      </Flow>
    </div>
  )
}
