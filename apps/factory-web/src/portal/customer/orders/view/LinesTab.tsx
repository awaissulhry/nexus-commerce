'use client'

import { BarChart3, Columns3, Info, List, Shirt, Tag } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'
import { EditModeBar } from '../../../../lib/i18n/ds-parts'
import { OrderLinesTable, ownColumnsOfRecord } from '../../../../lib/order-lines'
import type { OrderRecord } from '../api'
import { shownLinesOf } from '../model'
import { linesModeOf, NO_ASKS, orderLinePricesOf, orderLineRowsOf } from '../order-lines'
import { chargesOf, lineGroupsOf, linesAnswerOf } from '../overview/look'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { AnswerLine, Flow, Row, Section } from './sections'
import { KeyValues } from './overview/LookCards'
import './overview/look.css' // owb-po-lm3

/**
 * owb-po6.1 (plan § 5j; the ONE lines table, web A's: mounted, never edited) + owb-po-lm3 (LOOK MATCH, design `rec.js linesTab()`) —
 * Order › Lines as the prototype draws it: ONE answer band ("3 pieces · 3 lines · 0 charges · promised … · total …") with "Add a
 * column…" and the chip "After Confirm a change is an ask"; ONE card per product + material, its head ONE line (the product, its
 * material or "Material: not decided", its pieces) holding A's table for those lines; then Charges and Totals side by side. After Confirm typing a line's pieces
 * makes an ASK (nothing changes before the factory answers): the save bar says how many wait, with Undo · Discard · Review and ask….
 * Money only for a price holder.
 */
export function LinesTab({ model, record, actions }: { model: OrderRecordViewModel; record: OrderRecord; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const page = usePageWords()
  const { t } = words
  const money = record.seesPrices
  const currency = record.order.currency
  const rows = orderLineRowsOf(record)
  const mode = linesModeOf(record.order.status)
  const asks = model.lineAsks ?? NO_ASKS
  const asked = asks.order.length
  const columns = ownColumnsOfRecord(record.ownColumns)
  const groups = lineGroupsOf(record.lines, words)
  const answer = linesAnswerOf(record, words)
  const charges = chargesOf(record.lines)
  const pieces = shownLinesOf(record.lines).reduce((sum, line) => sum + line.quantity, 0)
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
        prices: orderLinePricesOf(record),
        pending: false,
        removed: [],
        // Asking is the band's right too: who may not ask reads the lines, with why.
        writeHeld: mode === 'confirmed' ? model.changeHeld : null,
        saving: [],
        columnsDoor: false,
        door: 'portal',
        // owb-po-lm2b: the order page's column order — Line · Sizes · Pieces · Material · Factory price · Line total · Your price.
        layout: 'record',
      }}
      actions={{
        onAsk: (rowId, field, value) => (field === 'pieces' ? actions?.onLineAsk?.(rowId, value) : undefined),
        onOwnValue: (rowId, columnId, value, version) => actions?.onOwnValue?.(rowId, columnId, value, version),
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
        <EditModeBar
          count={asked}
          message={
            <span className="fw-pord-asks">
              {page('lines.asked', { count: asked })}{' '}
              <Button size="sm" variant="quiet" onClick={() => actions?.onUndoAsk?.()}>
                {page('lines.undo')}
              </Button>
            </span>
          }
          onDiscard={() => actions?.onDiscardAsks?.()}
          onApply={() => actions?.onReviewAsks?.()}
          applyLabel={page('lines.review')}
          applyHeldReason={model.changeHeld}
          saveShortcut
        />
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
              rows={[
                [t('look.totals.pieces'), String(pieces)],
                [t('look.totals.lines'), words.money(linesTotal, currency)],
                [t('look.totals.charges'), words.money(chargesTotal, currency)],
                // The order's VAT, so the total is what the customer pays (the design's sum has no VAT line; the order has one).
                [t('look.totals.vat'), words.money(typeof record.order.vatAmount === 'number' ? record.order.vatAmount : null, currency)],
                [t('look.totals.total'), <strong key="total">{words.money(typeof record.order.grossAmount === 'number' ? record.order.grossAmount : null, currency)}</strong>],
              ]}
            />
          ) : null}
        </Section>
      </Flow>
    </div>
  )
}
