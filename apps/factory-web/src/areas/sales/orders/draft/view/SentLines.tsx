'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChartColumn, Kanban, List, Plus, RefreshCw, Shirt, Tag as TagIcon } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatNumber } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, Section } from '../../../../../lib/record-sections/Kit'
import { draftBannerOf } from '../../../../../lib/order-draft/model'
import type { DraftRecord, SavedBy } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import type { ProductsTableActions } from '../../../../../lib/order-draft/view/ProductsTable'
import type { OrderLinesActions } from '../../../../../lib/order-lines/view/OrderLinesTable' // owr-s2-fl2 row 9
import { linesFromTable } from '../../../../../lib/order-draft/view/DraftPage'
import { lineRowsOfDraft, ownColumnsOfRecord, OrderLinesTable, useLinesWords, type LinesGroup, type ModelStyle, type NewDesignKind } from '../../../../../lib/order-lines'
import { useFlowWords } from '../../record/flow-words'
import { sentGroupsOf, sentPricesOf, sentTotalsOf, type SentGroup } from '../sent-lines'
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
  /** A refused write in the page's words (a cell, a take-out), or null — said in ONE banner on top, as the draft form said it. */
  readonly problem: string | null
  /** The order changed elsewhere while a window was typed in: "Read it again". */
  readonly stale: boolean
  readonly staleBy?: SavedBy | null
}

export function SentLines({ model, table, ownColumns, dialogs = null, onReload, onSendKey }: { model: SentLinesModel; /** owr-s2-fl2 row 9: the customer's own columns (OfficeDraftPage) */ ownColumns?: Pick<OrderLinesActions, 'onOwnValue' | 'onColumns'> | undefined; /** the office's products-table actions (OfficeDraftPage), mapped onto the ONE table */ table?: ProductsTableActions; /** the page's windows (Sizes, options, the Confirm window …) */ dialogs?: ReactNode; /** "Read it again" (the order changed elsewhere) */ onReload?: () => void; /** ⌘↵: the band's Confirm the order… (its aria-keyshortcuts), as on the draft form */ onSendKey?: () => void }) {
  const t = useT('orders')
  const dw = useDraftWords()
  const f = useFlowWords()
  const lw = useLinesWords()
  const locale = useLocale()
  const { record } = model
  const request = record.request
  const styles: ModelStyle[] = (model.styles ?? []).map((style) => ({ id: style.id, code: style.code, name: style.name, ownLabel: style.ownLabel ?? true, ...(style.colours ? { colours: style.colours } : {}) }))
  // A sent order offers no new design's kind (its made-to-measure list is the draft's), as the draft page's table did.
  const kinds: NewDesignKind[] = (request.madeToMeasure?.garmentTypes ?? []).map((type) => ({ code: type.code, words: type.words[locale] }))
  // The office's pieces come from the Sizes window (counted), as on the draft page's table.
  // owr-s2-30 (look round 5, F; prototype rec.js:375 `ibtn('leNote', …, 'msg')` at the row's end): each line carries its note on the order
  // (null: none yet), so the table draws the line's notes icon and its row ("On the order — the customer sees it").
  const noteOf = new Map([...request.lines, ...(request.customLines ?? [])].map((line) => [line.id, line.note ?? null] as const))
  const rows = lineRowsOfDraft(request, { styles, kinds, toMessage: true /* owr-s1-f4: the office's door */ }).map((row) => ({ ...row, pieces: { ...row.pieces, typed: false }, note: noteOf.get(row.id) ?? null }))
  const garmentWords = (code: string) => (request.customLines ?? []).find((line) => line.garmentType?.code === code)?.garmentType?.words[locale] ?? null
  const groups = sentGroupsOf(rows, garmentWords)
  const prices = sentPricesOf(record)
  const totals = sentTotalsOf(rows, prices)
  const money = (amount: number | null) => (amount === null ? '—' : (lw.money(amount.toFixed(2), request.currency) ?? '—'))
  // owr-s2-fl2 (full list row 9): + the customer's own columns ("Add a column…", a line's value) beside the products-table actions.
  const fromTable = linesFromTable(table, rows, kinds)
  const actions = fromTable ? { ...fromTable, ...(ownColumns ?? {}) } : undefined
  // The table hands back the groups it was given (SentGroup, held while a pointer is down): each card reads its own group, never a lookup.
  const card = (group: LinesGroup, lines: ReactNode) => {
    const one = group as SentGroup
    return (
      <Section
        id={`line-group-${one.n}`}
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
  // ONE banner, by weight (the draft form's rule, draftBannerOf): the order changed elsewhere, else a refused write.
  const banner = draftBannerOf({ offline: false, stale: model.stale, refused: model.problem !== null, notice: false, problems: 0 })
  return (
    <div
      className="fw-lt"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSendKey) {
          event.preventDefault()
          onSendKey()
        }
      }}
    >
      {banner === 'stale' ? (
        <Banner
          tone="warning"
          title={dw.t('draft.stale')}
          action={
            <Button size="sm" onClick={() => onReload?.()}>
              <RefreshCw size={14} aria-hidden /> {dw.t('draft.reload')}
            </Button>
          }
        >
          {model.staleBy ? <p>{dw.t('draftPage.changedBy', { name: model.staleBy.name ?? '' })}</p> : null}
        </Banner>
      ) : banner === 'refused' && model.problem ? (
        <Banner tone="danger" title={model.problem} />
      ) : null}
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
          columnsDoor: model.sentAdds, // owr-s2-fl2 row 9 (rec.js:385): "Add a column…" for who may change the Sent order
          door: 'office',
          layout: 'record', // the order page's columns: Line · Sizes · Pieces · Material
          stack: 'least', // one card a line below the columns' least widths: never cut at the right
          groups,
          countedOpensSizes: true, // owr-s2-30 (prototype rec.js linesTab: Pieces is a field): the counted pieces in the field face; a press opens Sizes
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
