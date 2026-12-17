'use client'

import type { ReactNode } from 'react'
import { ChartColumn, Tag as TagIcon } from 'lucide-react'
import { useT } from '../../../../../../lib/i18n/provider'
import { Section } from '../../../../../../lib/record-sections/Kit'
import type { Order } from '../../../api'
import { useFlowWords } from '../../flow-words'
import { chargesOf } from '../../lines-table'
import type { AddChargeActions, AddChargeModel } from '../../lines-charge' // owr-s2-9w G3
import { ChargeAdd } from './ChargeAdd' // owr-s2-9w G3: the design's add row under the charges

/**
 * owb-of-lm4 (LOOK MATCH; prototype rec.js linesTab) — the two cards under the order's lines: Charges ("No extra charge." or each charge) |
 * Totals (the sums for who sees prices, the pieces for everybody else: no word of a price), side by side from 900 px of the tab, one under
 * the other below. Draws its props; fetches nothing.
 */
// owr-s2-9w G3: `addCharge` — "Add a charge" is live (null / absent: today's card, its words "A charge changes from the quote"); its row
// under the charges only for who may add one (`may`: the price grain and the amendment's rule). The ⓘ then says the design's words.
export function LinesFoot({ order, pieces, prices, charges, totals, addCharge = null, addActions }: { readonly order: Order; readonly pieces: number; /** the price grain */ readonly prices: boolean; /** each charge, drawn inside the card */ readonly charges: ReactNode; /** the sums, for who sees prices */ readonly totals: ReactNode; readonly addCharge?: AddChargeModel | null; readonly addActions?: AddChargeActions }) {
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
              <b>{t('lines.head.pieces', { count: pieces })}</b>.
            </>
          )
        }
        info={prices ? <p>{f('lm.lines.totalsInfo')}</p> : undefined}
      >
        {prices ? totals : null}
      </Section>
    </div>
  )
}

