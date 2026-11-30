'use client'

import type { ReactNode } from 'react'
import { ChartColumn, List, PencilLine, Plus, Tag as TagIcon } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { AnswerLine, Section } from '../../../../../../lib/record-sections/Kit'
import { dayInstant, isFinal } from '../../../model'
import type { Order } from '../../../api'
import type { LinesHead as HeadFigures } from '../../lines-table'
import { useFlowWords } from '../../flow-words'
import { ADD_STYLE_ID } from './LinesHead'
import { chargesOf } from '../../lines-table'
import type { AddChargeActions, AddChargeModel } from '../../lines-charge' // owr-s2-9w G3
import { ChargeAdd } from './ChargeAdd' // owr-s2-9w G3: the design's add row under the charges

/**
 * owb-of-lm4 (LOOK MATCH; the Owner 2026-11-28: "the exact replicate"; prototype rec.js linesTab) — the Lines tab's design face on the
 * real page: ONE tinted answer line on top ("12 pieces · 2 lines · 0 charges · promised 25/12/2026.", Add a line at its end), and under
 * the lines the two cards side by side: Charges ("No extra charge." or each charge) | Totals (the sums for who sees prices; for sales
 * "12 pieces. You change pieces, sizes and notes; prices are set by someone who sees them."). Draws its props; fetches nothing.
 */
export function LinesAnswer({ order, head, writes, held, busy, mayPromise, promiseHeld = null, onAdd, onPromise, more, total = null }: { /** owr-s2-16 (prototype rec.js linesTab answer "· total € 1,080."): the total before VAT in words, price readers only */ readonly total?: string | null; readonly order: Order; readonly head: HeadFigures; /** who may change lines (Add a line) */ readonly writes: boolean; readonly held: string | null; readonly busy: string | null; /** who may change the promise (the date is a door) */ readonly mayPromise: boolean; /** why the date cannot change now (words), else null */ readonly promiseHeld?: string | null; readonly onAdd?: () => void; readonly onPromise?: () => void; /** the tab's ⋯ (LinesHead's menu), at the end */ readonly more?: ReactNode }) {
  const t = useT('orders')
  const f = useFlowWords()
  const locale = useLocale()
  const date = order.promiseDate ? formatDate(dayInstant(order.promiseDate), { locale }) : null
  const late = (order.daysLate ?? 0) > 0
  return (
    <AnswerLine
      icon={<List aria-hidden />}
      tone="orange"
      doors={
        <>
          {writes && !isFinal(order) ? (
            <Button id={ADD_STYLE_ID} size="sm" variant="secondary" heldReason={held ?? busy} aria-keyshortcuts="n" onClick={() => onAdd?.()}>
              <Plus size={14} aria-hidden /> {f('lm.lines.add')}
            </Button>
          ) : null}
          {more}
        </>
      }
    >
      <b>{t('lines.head.pieces', { count: head.pieces })}</b> · {t('lines.head.lines', { count: head.lines })} · {t('lines.head.charges', { count: head.charges })} ·{' '}
      {date ? (
        <>
          {f('lm.lines.promised')}{' '}
          {mayPromise && !isFinal(order) ? (
            <Button size="sm" variant="quiet" heldReason={promiseHeld ?? busy} aria-label={t('lines.head.readyByChange')} onClick={() => onPromise?.()}>
              <b>{date}</b> <PencilLine size={13} aria-hidden />
            </Button>
          ) : (
            <b>{date}</b>
          )}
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

