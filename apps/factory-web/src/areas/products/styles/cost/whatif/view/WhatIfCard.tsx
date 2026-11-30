'use client'

import { Info, SlidersHorizontal, Undo2 } from 'lucide-react'
import { Field, KeyValue } from '@nexus/ui/components'
import { Button, Input, Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { Section } from '../../../../../../lib/record-sections/Kit'
import type { Words } from '../../now/model'
import type { WhatIfAnswer, WhatIfInput } from '../model'
import '../../now/cost.css'

/**
 * owb-pd5b step 5.3 (S4; design plan § 5zh "What if"; prototype cost.js prodCostTab › what) — a calculator: materials %, work %, a price
 * → the new cost, the margin at that price (keeps the target · under the target · under the cost, in words), the price for the target.
 * Nothing is saved; it counts with the cost now, not with the standard cost (the card says it). Draws its model; fetches nothing.
 * owr-s4-14c (look round 2 SP-15; prototype js/cost.js:80 `sec({ title:'What if', icon:'sliders', tone:'violet', info, acts })`): the
 * section kit's head — the violet sliders tile, Clear (only once something is typed), the ⓘ ("A calculator …"; no subtitle any more).
 * owr-s4-15c (look round 3 SP-15 d; cost.js:81-82): the three fields wrap as the design's `.needin` (two a row on a phone), the three
 * results side by side in small capitals (the DS KeyValue's own terms).
 */

export interface WhatIfModel {
  readonly input: WhatIfInput
  readonly answer: WhatIfAnswer
  readonly targetPct: number
  /** The cost now is only known so far (an input is missing). */
  readonly partial: boolean
  readonly money: (amount: string | null | undefined) => string
}

const VERDICT_TONE = { KEEPS: 'success', UNDER_TARGET: 'warning', UNDER_COST: 'danger' } as const

export function WhatIfCard({ model, onInput, onClear }: { model: WhatIfModel; onInput: (input: WhatIfInput) => void; onClear: () => void }) {
  const t = useT('products-cost')
  const say = (words: Words) => t(words.key, words.params)
  const { input, answer } = model
  const set = (patch: Partial<WhatIfInput>) => onInput({ ...input, ...patch })
  // owb-pd-lm6 (prototype: "+ € 4.20" up, "− € 1.00" down, one sign, the € with its number).
  const up = answer.change !== null && Number(answer.change) > 0
  const change = answer.change === null || Number(answer.change) === 0 ? null : up ? t('whatif.more', { amount: model.money(answer.change) }) : t('whatif.less', { amount: model.money(String(Math.abs(Number(answer.change)))) })
  return (
    <Section
      id="ct-whatif"
      icon={<SlidersHorizontal />}
      tone="violet"
      title={t('whatif.title')}
      info={<p>{t('whatif.intro')}</p>}
      buttons={
        answer.touched
          ? [
              <Button key="clear" size="sm" onClick={onClear}>
                <Undo2 size={13} aria-hidden /> {t('whatif.clear')}
              </Button>,
            ]
          : []
      }
    >
      <div className="fw-ct-body">
        <div className="fw-ct-fields">
          <Field label={t('whatif.materials')} error={answer.problems.materialsPct ? say(answer.problems.materialsPct) : undefined}>
            <Input value={input.materialsPct} inputMode="text" maxLength={8} placeholder="+10" aria-label={t('whatif.materialsLabel')} onChange={(event) => set({ materialsPct: event.target.value })} />
          </Field>
          <Field label={t('whatif.work')} error={answer.problems.workPct ? say(answer.problems.workPct) : undefined}>
            <Input value={input.workPct} inputMode="text" maxLength={8} placeholder="+5" aria-label={t('whatif.workLabel')} onChange={(event) => set({ workPct: event.target.value })} />
          </Field>
          <Field label={t('whatif.price')} error={answer.problems.price ? say(answer.problems.price) : undefined}>
            <Input value={input.price} inputMode="decimal" maxLength={12} aria-label={t('whatif.priceLabel')} onChange={(event) => set({ price: event.target.value })} />
          </Field>
        </div>
        {/* owr-s4-15c (look round 3 SP-15 d; prototype js/cost.js:82 `kv([…])`, css/v2.css:883 `.kv{grid-template-columns:repeat(auto-fit,
            minmax(170px,1fr))} .kv dt{…uppercase…}`, :893 `.kv{grid-template-columns:1fr 1fr}` on a phone): the three results side by
            side under small capitals — COST · MARGIN AT THAT PRICE · PRICE FOR n % — two a row on a phone (was: one stacked column). */}
        <KeyValue
          columns={3}
          phoneColumns={2}
          items={[
            {
              label: t('whatif.cost'),
              value:
                answer.cost === null ? (
                  '—'
                ) : (
                  <span className="fw-ct-name">
                    <b>{model.money(answer.cost)}</b>
                    {change && <span className={up ? 'fw-ct-up' : 'fw-ct-down'}>{change}</span>}
                  </span>
                ),
            },
            {
              label: t('whatif.margin'),
              value:
                answer.margin === null ? (
                  '—'
                ) : (
                  <span className="fw-ct-name">
                    <b>{`${answer.margin < 0 ? '− ' : ''}${Math.abs(answer.margin)} %`}</b>
                    {answer.verdict && <Tag tone={VERDICT_TONE[answer.verdict]}>{t(`whatif.verdict.${answer.verdict}`, { target: model.targetPct })}</Tag>}
                  </span>
                ),
            },
            { label: t('whatif.forTarget', { target: model.targetPct }), value: answer.priceForTarget === null ? '—' : <b>{model.money(answer.priceForTarget)}</b> },
          ]}
        />
        <p className="fw-ct-note">
          <Info size={14} aria-hidden /> {t(model.partial ? 'whatif.nothingSavedPartial' : 'whatif.nothingSaved', { target: model.targetPct })}
        </p>
      </div>
    </Section>
  )
}
