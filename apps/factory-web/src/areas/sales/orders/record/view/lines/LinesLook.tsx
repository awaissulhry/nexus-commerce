'use client'

import type { ReactNode } from 'react'
import { ChartColumn, Columns3, List, Plus, Tag as TagIcon } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { AnswerLine, Section } from '../../../../../../lib/record-sections/Kit'
import { dayInstant } from '../../../model'
import type { Order } from '../../../api'
import type { LinesHead as HeadFigures } from '../../lines-table'
import { useFlowWords } from '../../flow-words'
import { ADD_STYLE_ID } from './LinesHead'
import { chargesOf } from '../../lines-table'
import type { AddChargeActions, AddChargeModel } from '../../lines-charge' // owr-s2-9w G3
import { ChargeAdd } from './ChargeAdd' // owr-s2-9w G3: the design's add row under the charges
import { useLinesWords } from '../../../../../../lib/order-lines' // owr-s2-f2a: the own columns' door words

/**
 * owb-of-lm4 (LOOK MATCH; the Owner 2026-11-28: "the exact replicate"; prototype rec.js linesTab) — the Lines tab's design face on the
 * real page: ONE tinted answer line on top ("12 pieces · 2 lines · 0 charges · promised 25/12/2026.", Add a line at its end), and under
 * the lines the two cards side by side: Charges ("No extra charge." or each charge) | Totals (the sums for who sees prices; for sales
 * "12 pieces. You change pieces, sizes and notes; prices are set by someone who sees them."). Draws its props; fetches nothing.
 */
export function LinesAnswer({ order, head, adds, held, busy, onAdd, more, total = null, columns = null }: { /** owr-s2-f2a (finish row 5; prototype rec.js:385 `may.edit && lcMay`): the customer's own columns' door — how many are on, and what opens the window; null: no door */ readonly columns?: { readonly count: number; readonly onOpen: () => void } | null; /** owr-s2-16 (prototype rec.js linesTab answer "· total € 1,080."): the total before VAT in words, price readers only */ readonly total?: string | null; readonly order: Order; readonly head: HeadFigures; /** owr-s2-f2b W7 (P rec.js:323 + :385): "Add a line" is drawn — who changes the order, CONFIRMED, not printed yet (add-line.ts addLineShown) */ readonly adds: boolean; readonly held: string | null; readonly busy: string | null; readonly onAdd?: () => void; /** owr-s4-f7c-more: the tab's "More ▾" (LinesHead's menu), at the end — a reader on the read table only (no line ⋯ there) */ readonly more?: ReactNode }) {
  const t = useT('orders')
  const f = useFlowWords()
  const lines = useLinesWords() // owr-s2-f2a
  const locale = useLocale()
  const date = order.promiseDate ? formatDate(dayInstant(order.promiseDate), { locale }) : null
  const late = (order.daysLate ?? 0) > 0
  return (
    <AnswerLine
      icon={<List aria-hidden />}
      tone="orange"
      doors={
        <>
          {adds ? (
            <Button id={ADD_STYLE_ID} size="sm" variant="secondary" heldReason={held ?? busy} aria-keyshortcuts="n" onClick={() => onAdd?.()}>
              <Plus size={14} aria-hidden /> {f('lm.lines.add')}
            </Button>
          ) : null}
          {columns ? (
            <Button size="sm" variant="secondary" heldReason={busy} onClick={columns.onOpen}>
              <Columns3 size={14} aria-hidden /> {columns.count > 0 ? lines.t('columns.some', { n: columns.count }) : lines.t('columns.none')}
            </Button>
          ) : null}
          {more}
        </>
      }
    >
      <b>{t('lines.head.pieces', { count: head.pieces })}</b> · {t('lines.head.lines', { count: head.lines })} · {t('lines.head.charges', { count: head.charges })} ·{' '}
      {date ? (
        <>
          {/* owr-s2-39a step 6 (look round 7 S2-13; P/rec.js linesTab answer "promised <b>18/12/2026</b>"): the day is words, no pencil — the
              promise changes from the band's "More for this order", Production › Dates and Overview › Next dates (one window). */}
          {f('lm.lines.promised')} <b>{date}</b>
          {total ? (
            <>
              {' · '}
              {f('owr.lines.total')} <b>{total}</b>
            </>
          ) : null}
          .
        </>
      ) : (
        <>
          {f('lm.lines.noPromise')}
          {total ? (
            <>
              {' · '}
              {f('owr.lines.total')} <b>{total}</b>
            </>
          ) : null}
          .
        </>
      )}
      {late ? (
        <>
          {' '}
          <Tag tone="danger">{t('lines.head.late', { count: order.daysLate! })}</Tag>
        </>
      ) : null}
    </AnswerLine>
  )
}

/** The two cards under the lines (prototype: Charges | Totals), side by side from 900 px of the tab, one under the other below. */
// owr-s2-9w G3: `addCharge` — "Add a charge" is live (null / absent: today's card, its words "A charge changes from the quote"); its row
// under the charges only for who may add one (`may`: the price grain and the amendment's rule). The ⓘ then says the design's words.
export function LinesFoot({ order, pieces, prices, charges, totals, readOnly = false, addCharge = null, addActions }: { readonly order: Order; readonly pieces: number; /** the price grain */ readonly prices: boolean; /** owb-of-lm20: the lines are only read here (prototype, Dina: "You read the lines. Prices are not part of your access.") */ readonly readOnly?: boolean; /** today's charges block body (each charge), drawn inside the card */ readonly charges: ReactNode; /** today's totals (the sums) for who sees prices */ readonly totals: ReactNode; readonly addCharge?: AddChargeModel | null; readonly addActions?: AddChargeActions }) {
  const t = useT('orders')
  const f = useFlowWords()
  const none = chargesOf(order).length === 0
  // owb-of-lm20: its own class — fw-lt-foot is the table foot's inline row (it made the pair an inline-flex: Totals one letter a line)
  return (
    <div className="fw-pt-pairs fw-lt-cards">
      <Section id="charges" title={t('lines.charges.title')} icon={<TagIcon aria-hidden />} tone="slate" answer={none ? f('lm.lines.noCharge') : null} info={<p>{addCharge ? f('owr.charge.info') : f('lm.lines.chargesInfo')}</p>}>
        {none ? null : charges}
        {addCharge?.may && prices ? <ChargeAdd order={order} model={addCharge} actions={addActions} /> : null}
      </Section>
      <Section
        id="totals-lines"
        title={t('lines.totals')}
        icon={<ChartColumn aria-hidden />}
        tone="emerald"
        answer={
          prices ? null : (
            <>
              <b>{t('lines.head.pieces', { count: pieces })}</b>. {readOnly ? f('lm.lines.readHow') : t('lines.head.salesHow')}
            </>
          )
        }
        info={<p>{f('lm.lines.totalsInfo')}</p>}
      >
        {prices ? totals : null}
      </Section>
    </div>
  )
}

