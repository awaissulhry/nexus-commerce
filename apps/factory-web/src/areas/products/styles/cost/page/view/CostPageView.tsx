'use client'

import { Fragment, type ReactNode } from 'react'
import { ChartColumn, Lock, SlidersHorizontal } from 'lucide-react'
import { Banner, Disclosure } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import { AnswerLine, Section, type SectionTone } from '../../../../../../lib/record-sections/Kit'
import { BySizeCard } from '../../bysize/view/BySizeCard'
import { SizeCostCard, type SizeCostModel } from '../../bysize/view/SizeCostCard'
import { CostStepsCard } from '../../components/view/CostStepsCard'
import { TargetPriceCard } from '../../goalseek/view/TargetPriceCard'
import { CostNowCard, type CostNowModel } from '../../now/view/CostNowCard'
import type { KeepRowModel } from '../../now/view/KeepRow'
import type { OtherCostsActions, OtherCostsModel } from '../../now/view/OtherCosts'
import { PriceCard, type PriceCardModel } from '../../now/view/PriceCard'
import type { Words } from '../../now/model'
import { rich } from '../../now/view/rich'
import { SizeMixCard } from '../../sizemix/view/SizeMixCard'
import { KeptCard, type KeptCardModel } from '../../kept/view/KeptCard'
import { VersionsCard } from '../../versions/view/VersionsCard'
import type { CostSheetsActions, CostSheetsModel } from '../../versions/view/CostSheetsView'
import { WhatIfCard, type WhatIfModel } from '../../whatif/view/WhatIfCard'
import type { WhatIfInput } from '../../whatif/model'
import '../../../styles.css'
import '../../versions/cost-sheets.css'
import '../../now/cost.css'

/**
 * owb-pd5b step 5.3 (S4; design plan § 5zh, in its order) — the product tab "Cost", for the cost grain only: the line on top (standard
 * cost against the cost now, the difference, how many agreed prices are under the target) · Cost of one piece, now (the bar of 4 parts
 * and how each is worked out; "Keep … as the standard cost…", "The factory's rates…") · Price against cost · By size and What if side by
 * side where the room is wide · Standard cost, kept (the versions and their approval). ONE closed "More" keeps today's depth, nothing
 * lost: the other costs step by step, the target price of a version, the size mix, and the sheet line by line with its material prices
 * and rates. Draws its model; fetches nothing (../CostPage.tsx).
 * owr-s4-14c (look round 2 SP-15, SP-16; prototype js/cost.js:48 `answerLine('chart', tone, '<b>Standard cost € x</b> …')`, :89-90 the
 * rates' `sec`): the answer line is the shared AnswerLine card (its chart tile, the design's tone, the bold lead "Standard cost € x");
 * every card has the section kit's head (its icon tile, its ⓘ, no subtitle); the rates card says the rates of THIS route in one line.
 * The tab's room is also the kit's room (`pt`, cost.css), so the heads follow its width as on the other product tabs.
 * owr-s4-15c (look round 3 SP-15 e; prototype js/cost.js:50, :73-76, :91): "By size" is the design's card from the live cost (Size ·
 * Materials · Cost now · Against <base>, the answer sentence), beside What if, only for a product whose cost differs by size; else What
 * if stands beside the rates. The version's "Cost by size and size surcharges" (its suggested surcharge, Use) moved under "More".
 */

export interface CostPageModel {
  readonly top: readonly Words[]
  /** owr-s4-6 (C9; prototype cost.js:49): the chips "The material of the cost sheet" — only with more than one leather (else absent / null). */
  readonly leathers?: { readonly chips: readonly { readonly valueId: string; readonly name: string }[]; readonly picked: string } | null
  /** A released revision: its material list and route are frozen; prices, rates and other costs move at any time. */
  readonly frozen: { readonly revision: number } | null
  readonly notice: Words | null
  readonly now: CostNowModel
  readonly price: PriceCardModel
  readonly whatIf: WhatIfModel | null
  /** owr-s4-15c (SP-15 e; cost.js:73-76): "By size" from the live cost; null / absent: the cost is the same in every size (no card). */
  readonly sizes?: SizeCostModel | null
  /** owb-pd-lm5: the inline Keep row (null: the cost now is not known). */
  readonly keep: KeepRowModel | null
  /** owb-pd-lm5: the answer line's tone (prototype answerLine: red under the cost, yellow under the target or higher, green). */
  readonly tone: 'danger' | 'warning' | 'success'
  readonly sheets: CostSheetsModel
  /** owr-s4-14c (SP-15; cost.js:90): the rates card's one sentence (the route's cost of one minute, efficiency, overhead); null: not known. */
  readonly rates?: readonly Words[] | null
  /** owb-pd-lm6: "Standard cost, kept" as the prototype's versions table. */
  readonly kept: KeptCardModel
  /** owb-pd-lm6: the product's other costs of one piece (null: no cost grain). */
  readonly other: OtherCostsModel | null
}

export interface CostPageActions {
  /** owr-s4-6 (C9): a leather chip pressed (its option value). */
  readonly onLeather?: (valueId: string) => void
  readonly onKeepReason: (text: string) => void
  readonly onKeep: () => void
  readonly onRetryNow: () => void
  readonly onRetryPrice: () => void
  readonly onWhatIf: (input: WhatIfInput) => void
  readonly onWhatIfClear: () => void
  readonly sheets?: CostSheetsActions
  readonly other?: OtherCostsActions
}

export function CostPageView({ model, actions, ratesDoor, detail }: { model: CostPageModel; actions: CostPageActions; ratesDoor?: ReactNode; detail?: ReactNode }) {
  const t = useT('products-cost')
  const say = (words: Words) => t(words.key, words.params)
  const { sheets } = model
  const whatIf = model.whatIf ? <WhatIfCard model={model.whatIf} onInput={actions.onWhatIf} onClear={actions.onWhatIfClear} /> : null
  // owb-pd-lm5: the factory's rates (prototype "The factory’s rates" card: what they are + the window's door). owr-s4-14c (SP-15;
  // cost.js:89-90): the kit's head (orange sliders tile, the door, the ⓘ with what they are) and the route's rates as its one sentence.
  const rates = (
    <Section
      id="ct-rates"
      icon={<SlidersHorizontal />}
      tone="orange"
      title={t('ratesCard.title')}
      info={<p>{t('ratesCard.answer')}</p>}
      buttons={ratesDoor ? [<Fragment key="rates">{ratesDoor}</Fragment>] : []}
      answer={model.rates && model.rates.length > 0 ? rich(t('ratesCard.line', { parts: model.rates.map(say).join(' · ') })) : undefined}
    >
      {null}
    </Section>
  )
  return (
    <div className="fw-ct-room">
      <div className="fw-ct fw-csheet">
        {/* owb-pd-lm5 (LOOK MATCH, prototype prodCostTab): the answer line on top, tinted by the margin, then ONE lock line. owr-s4-14c
            (SP-15; cost.js:48): the shared AnswerLine card — its chart tile, the tone, the bold lead "Standard cost € x". */}
        <AnswerLine
          icon={<ChartColumn />}
          tone={LINE_TONE[model.tone]}
          doors={
            /* owr-s4-6 (C9; prototype cost.js:49): the leather chips at the line's end; the cost now, the standard and Price against cost follow. */
            model.leathers ? (
              <span className="fw-pd-chips fw-ct-line-chips" role="group" aria-label={t('top.leathers')}>
                {model.leathers.chips.map((chip) => (
                  <FilterChip key={chip.valueId} pressed={chip.valueId === model.leathers!.picked} onClick={() => actions.onLeather?.(chip.valueId)}>
                    {chip.name}
                  </FilterChip>
                ))}
              </span>
            ) : undefined
          }
        >
          {rich(model.top.map(say).join(' '))}
        </AnswerLine>
        {model.frozen && (
          <p className="fw-ct-note">
            <Lock size={14} aria-hidden /> {t('top.frozen', { revision: model.frozen.revision })}
          </p>
        )}
        {model.notice && <Banner tone="success" title={say(model.notice)} />}

        <CostNowCard model={model.now} keep={model.keep} onKeepReason={actions.onKeepReason} onKeep={actions.onKeep} onRetry={actions.onRetryNow} ratesDoor={ratesDoor} other={model.other && actions.other ? { model: model.other, actions: actions.other } : null} />
        <PriceCard model={model.price} onRetry={actions.onRetryPrice} />

        {/* owb-pd-lm6 (prototype prodCostTab's order): By size ⟷ What if, then Standard cost, kept, then the rates; a product with no
            By size: What if ⟷ the rates, then Standard cost, kept (no card stands beside an empty half). owr-s4-15c (cost.js:91 `sized`):
            By size = the live cost differs by size. */}
        {model.sizes ? (
          <>
            <div className="fw-ct-pair">
              <SizeCostCard model={model.sizes} />
              {whatIf}
            </div>
            <KeptCard model={model.kept} />
            {rates}
          </>
        ) : (
          <>
            {/* owr-s4-20b (look round 4 SP-16; prototype js/cost.js:91 `secGrid(what, rates)` — "no card stands beside an empty half"):
                What if │ rates side by side; with no What if (no cost now: KS-01 has no colourway) the rates card takes the whole row. */}
            {whatIf ? (
              <div className="fw-ct-pair">
                {whatIf}
                {rates}
              </div>
            ) : (
              rates
            )}
            <KeptCard model={model.kept} />
          </>
        )}

        <Disclosure summary={t('more.summary')}>
          <div className="fw-ct">
            {/* The versions' own work (approve and lock, compare, a new version, a draft's lines): nothing lost. */}
            {sheets.versions && <VersionsCard model={sheets.versions} actions={actions.sheets?.versions} />}
            {/* owr-s4-15c (SP-15 e): the version's cost by size with its suggested surcharges and Use — kept, nothing lost. */}
            {sheets.bySize && <BySizeCard model={sheets.bySize} actions={actions.sheets?.bySize} />}
            {sheets.steps && <CostStepsCard model={sheets.steps} actions={actions.sheets?.steps} />}
            {sheets.goal && <TargetPriceCard key={sheets.goal.sheet?.id ?? 'none'} model={sheets.goal} actions={actions.sheets?.goal} />}
            {sheets.sizeMix && <SizeMixCard model={sheets.sizeMix} actions={actions.sheets?.sizeMix} />}
            {detail}
          </div>
        </Disclosure>
      </div>
    </div>
  )
}

/** owr-s4-14c: the page's tone as the kit's section tone (prototype answerLine: red · yellow · emerald). */
const LINE_TONE: Readonly<Record<CostPageModel['tone'], SectionTone>> = { danger: 'red', warning: 'yellow', success: 'emerald' }
