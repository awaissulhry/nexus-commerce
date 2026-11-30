'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChartColumn, Kanban, List, Plus, Shirt, Tag as TagIcon } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatNumber } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, Section } from '../../../../../lib/record-sections/Kit'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import type { ProductsTableActions } from '../../../../../lib/order-draft/view/ProductsTable'
import { linesFromTable } from '../../../../../lib/order-draft/view/DraftPage'
import { lineRowsOfDraft, ownColumnsOfRecord, OrderLinesTable, useLinesWords, type LinesGroup, type ModelStyle, type NewDesignKind } from '../../../../../lib/order-lines'
import { useFlowWords } from '../../record/flow-words'
import { sentGroupsOf, sentPricesOf, sentTotalsOf } from '../sent-lines'
import '../../record/view/lines/lines.css' // the Lines tab's room, its material tag and its two cards (Charges | Totals)
import '../../record/view/overview/flow-parts.css' // the Totals' facts two by two

/**
 * owr-s2-27b (the lead's decision (a), 2026-11-30: follow the design; prototype rec.js linesTab for a Sent order) — the SENT office order's
 * Lines tab as the order page's face: ONE answer line ("12 pieces · 2 lines · 0 charges · total € 5,040." + Add a line), ONE card per
 * kind + material holding the ONE lines table (Line · Sizes · Pieces · Material [· Unit price · Line total for who sees prices] · notes /
 * take out), then Charges ("No extra charge.") | Totals. The table's writes stay owb-of-wf3 / wf5's (the office's products-table actions:
 * Add a line, the cells, take-out while more than one line); our price (wf4) is typed on the Prices sheet and shows here as the Unit
 * price. The header facts read elsewhere, as the design (the band's title, "The order as it was written", Next dates, Order facts).
 */

export interface SentLinesModel {
  readonly record: DraftRecord
  /** The Model cell's styles (the customer's catalogue); null while not read. */
  readonly styles: readonly { readonly id: string; readonly code: string; readonly name: string; readonly ownLabel?: boolean; readonly colours?: ModelStyle['colours'] }[] | null
  /** Why nothing can be written now (words: a reader), or null. */
  readonly writeHeld: string | null
  /** The office changes this sent order's lines (owb-of-wf3 / wf5: the confirmed order's right). */
  readonly sentAdds: boolean
  /** "Add a line" drew a row that is not saved yet. */
  readonly pending: boolean
  readonly saving: readonly string[]
  /** The orders sheet at this order ("Open the sheet" on a card of lines in the customer's words); null: no number to find it by. */
  readonly sheetHref: string | null
}

export function SentLines({ model, table, dialogs = null }: { model: SentLinesModel; /** the office's products-table actions (OfficeDraftPage), mapped onto the ONE table */ table?: ProductsTableActions; /** the page's windows (Sizes, options, the Confirm window …) */ dialogs?: ReactNode }) {
  const t = useT('orders')
  const f = useFlowWords()
  const lw = useLinesWords()
  const locale = useLocale()
  const { record } = model
  const request = record.request
  const styles: ModelStyle[] = (model.styles ?? []).map((style) => ({ id: style.id, code: style.code, name: style.name, ownLabel: style.ownLabel ?? true, ...(style.colours ? { colours: style.colours } : {}) }))
  // A sent order offers no new design's kind (its made-to-measure list is the draft's), as the draft page's table did.
  const kinds: NewDesignKind[] = (request.madeToMeasure?.garmentTypes ?? []).map((type) => ({ code: type.code, words: type.words[locale] }))
  // The office's pieces come from the Sizes window (counted), as on the draft page's table.
  const rows = lineRowsOfDraft(request, { styles, kinds }).map((row) => ({ ...row, pieces: { ...row.pieces, typed: false } }))
  const garmentWords = (code: string) => (request.customLines ?? []).find((line) => line.garmentType?.code === code)?.garmentType?.words[locale] ?? null
  const groups = sentGroupsOf(rows, garmentWords)
  const prices = sentPricesOf(record)
  const totals = sentTotalsOf(rows, prices)
  const money = (amount: number | null) => (amount === null ? '—' : (lw.money(amount.toFixed(2), request.currency) ?? '—'))
  const actions = linesFromTable(table, rows, kinds)
  const card = (group: LinesGroup, lines: ReactNode) => {
    const index = groups.findIndex((entry) => entry.key === group.key)
    const one = groups[index]!
    return (
      <Section
        id={`line-group-${index + 1}`}
        title={one.kind === 'TEXT' ? f('owr.sentLines.asWritten') : one.kind === 'NONE' ? f('owr.sentLines.noModel') : (one.title ?? f('owr.sentLines.noModel'))}
        icon={<Shirt aria-hidden />}
        tone="orange"
        // prototype rec.js:378 `.lcard` head: the material as the dark tag, or "Material: not decided" (yellow); the card's pieces.
        tags={
          <>
            {one.material ? <span className="fw-lt-szb">{one.material}</span> : one.materialOpen ? <Tag tone="warning">{f('owr.lines.notDecidedFlag')}</Tag> : null}
            <span className="fw-sec-n">{t('lines.head.pieces', { count: one.pieces })}</span>
          </>
        }
        // prototype rec.js:378: a card of lines in the customer's words — "Pick the product in the sheet" + Open the sheet (the office's).
        buttons={
          one.kind === 'TEXT' && model.sheetHref
            ? [
                <span key="pick" className="fw-lt-quiet">
                  {f('owr.sentLines.pickInSheet')}
                </span>,
                <Button key="sheet" size="sm" variant="secondary" asChild>
                  <Link href={model.sheetHref}>
                    <Kanban size={14} aria-hidden /> {f('owr.sentLines.openSheet')}
                  </Link>
                </Button>,
              ]
            : undefined
        }
      >
        {lines}
      </Section>
    )
  }
  return (
    <div className="fw-lt">
      <AnswerLine
        icon={<List aria-hidden />}
        tone="orange"
        doors={
          model.sentAdds ? (
            <Button size="sm" variant="secondary" heldReason={model.writeHeld ?? (model.pending ? f('owr.sentLines.pending') : null)} onClick={() => actions?.onAdd?.()}>
              <Plus size={14} aria-hidden /> {f('lm.lines.add')}
            </Button>
          ) : null
        }
      >
        {/* prototype rec.js:385: "12 pieces · 2 lines · 0 charges · total € 5,040." — a Sent order has no promised date yet. */}
        <b>{t('lines.head.pieces', { count: totals.pieces })}</b> · {t('lines.head.lines', { count: rows.length })} · {t('lines.head.charges', { count: totals.charges })}
        {totals.total !== null ? (
          <>
            {' · '}
            {f('owr.lines.total')} <b>{money(totals.total)}</b>
          </>
        ) : null}
        .
      </AnswerLine>
      <OrderLinesTable
        model={{
          rows,
          mode: 'sent',
          sentAdds: model.sentAdds, // owb-of-wf3 / wf5: Add a line, the cells, take-out (never the last line)
          columns: ownColumnsOfRecord(request.ownColumns),
          styles,
          kinds,
          prices,
          pending: model.pending,
          removed: [],
          writeHeld: model.writeHeld,
          saving: model.saving,
          columnsDoor: false,
          door: 'office',
          layout: 'record', // the order page's columns: Line · Sizes · Pieces · Material
          stack: 'least', // one card a line below the columns' least widths: never cut at the right
          groups,
        }}
        actions={actions}
        card={card}
      />
      {/* prototype rec.js:388 secFlow(charges, totals): the two cards side by side. */}
      <div className="fw-pt-pairs fw-lt-cards">
        <Section id="charges" title={t('lines.charges.title')} icon={<TagIcon aria-hidden />} tone="slate" answer={f('lm.lines.noCharge')} info={<p>{f('owr.charge.info')}</p>}>
          {null}
        </Section>
        <Section
          id="totals-lines"
          title={t('lines.totals')}
          icon={<ChartColumn aria-hidden />}
          tone="emerald"
          answer={
            prices ? null : (
              <>
                <b>{t('lines.head.pieces', { count: totals.pieces })}</b>. {model.sentAdds ? t('lines.head.salesHow') : f('lm.lines.readHow')}
              </>
            )
          }
          info={<p>{f('owr.sentLines.totalsInfo')}</p>}
        >
          {prices ? (
            <dl className="fw-flow-kv fw-lt-tot2">
              <div>
                <dt>{t('lines.design.pieces')}</dt>
                <dd>{formatNumber(totals.pieces, locale)}</dd>
              </div>
              <div>
                <dt>{t('lines.design.lines')}</dt>
                <dd>{money(totals.lines)}</dd>
              </div>
              <div>
                <dt>{t('lines.design.charges')}</dt>
                <dd>{money(totals.charges)}</dd>
              </div>
              <div>
                <dt>{t('lines.design.total')}</dt>
                <dd>
                  <b>{money(totals.total)}</b>
                </dd>
              </div>
            </dl>
          ) : null}
        </Section>
      </div>
      {dialogs}
    </div>
  )
}
