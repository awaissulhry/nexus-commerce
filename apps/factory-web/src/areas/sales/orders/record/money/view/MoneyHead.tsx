'use client'

import type { ReactNode } from 'react'
import type { Order } from '../../../api'
import type { OrderRecordModel } from '../../record-model'
import { moneyHeadOf } from '../head'
import { MoneyAnswer } from './parts' // F-CM-k1: the shared answer line (its look); this file keeps the order's rule
import { keepNumbers, sentenceOf, useSay } from './say'
import { Banknote, Lock } from 'lucide-react' // owb-of-lm8
import { AnswerLine } from '../../../../../../lib/record-sections/Kit' // owb-of-lm8: the design's answer line
import { ANSWER_TONE } from '../../marks' // owb-of-lm8

/**
 * F-OM-101 (order MONEY tab, 10-design §3) — the tab's one answer, above the five sections (no card, no h2): a DS Banner in the
 * case's tone ("Deposit € 3,660.00 open, due 25/11/2026 · page sent 20/11/2026 · production waits for it."), and under it, said
 * ONCE for the whole tab, the money wall for this reader ("Amounts are shown to people who see prices.") and a closed order's
 * "its money plan no longer changes". Draws its model (money/head.ts); reads nothing.
 */
export function MoneyHead({ order, model, doors }: { order: Order; model: OrderRecordModel; /** owr-s2-37a step 4: the tab's ONE More menu (the design face). */ doors?: ReactNode }) {
  const say = useSay(order.currency)
  const head = moneyHeadOf({ order, schedule: model.schedule, settlement: model.settlement?.value ?? null, can: model.can, today: model.today, settlementFailed: model.can.viewInvoices && !!model.settlement?.problem })
  const below = [...head.wall, ...(head.closed ? [head.closed] : [])].map(say)
  const title = keepNumbers(sentenceOf(head.parts.map(say))) /* F-OM-fx6 (N11) */
  // owb-of-lm8 (LOOK MATCH; prototype rec.js moneyTab answerLine + its lock line): on the real page ONE tinted answer line in the case's
  // tone, the money wall said once under it.
  if (model.flow) {
    return (
      <>
        <AnswerLine icon={<Banknote aria-hidden />} tone={ANSWER_TONE[head.reading ? 'neutral' : head.tone] ?? 'slate'} doors={doors}>
          <b>{title}</b>
        </AnswerLine>
        {below.length > 0 ? (
          <p className="fw-pt-quiet">
            <Lock size={13} aria-hidden /> {below.join(' ')}
          </p>
        ) : null}
      </>
    )
  }
  return <MoneyAnswer tone={head.tone} reading={head.reading} title={title} below={below} />
}
