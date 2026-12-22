'use client'

/**
 * Outbound › FBA — the send window's price (Easy Send slice 4): one card with what the button books, and "Change" with
 * Amazon's other options and carriers in the same place. Words and rules: `sendPriceModel.ts` (pure, tested). The press
 * itself (POST …/choice with the price shown here) stays with FbaPlanModal.
 */
import { useId } from 'react'
import { CircleCheck, Clock, Info, Package, Truck } from 'lucide-react'

import type { FbaPlacementOption, FbaPlanView } from '@nexus/shared/fba-send'

import { Banner, Card } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

import { offeredPlacements, type ChoicePicks } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { PlanNowPick } from '../FbaPlanNow'
import { SendTransportPick } from './SendTransport'
import { transportLine } from './sendTransportModel'
import { PRICE_CARD_COPY, type PriceNow } from './sendPriceModel'
import s from './sendTransport.module.css'

export function SendPrice({ plan, price, option, picks, changing, onChanging, onOption, onPicks }: {
  plan: FbaPlanView
  price: PriceNow
  option: FbaPlacementOption | null
  picks: ChoicePicks
  changing: boolean
  onChanging: (open: boolean) => void
  onOption: (placementOptionId: string) => void
  onPicks: (picks: ChoicePicks) => void
}) {
  const id = useId()
  // Prices that ended cannot be changed, only asked for again.
  const canChange = !!option && price.state !== 'ended'
  const change = canChange ? (
    <Button size="sm" aria-expanded={changing} aria-controls={changing ? id : undefined} onClick={() => onChanging(!changing)}>
      {changing ? PRICE_CARD_COPY.changeDone : PRICE_CARD_COPY.change}
    </Button>
  ) : undefined
  return (
    <section className={s.now} aria-label="Amazon’s price">
      {price.warning && <Banner tone="warning" title={price.warning.title} action={price.state === 'book' ? undefined : change}>{price.warning.text}</Banner>}
      {price.state === 'book' && option && (
        <Card
          header={<span className={s.name}><Truck size={14} aria-hidden />{price.title}</span>}
          headerAction={<span className={s.price}>{price.price ?? 'No charge'}</span>}
        >
          <div className={s.priceBody}>
            <ul className={s.lines}>
              <li>{price.fee === 'No Amazon fee' ? <CircleCheck size={13} aria-hidden /> : <Info size={13} aria-hidden />}<span>{price.fee}</span></li>
              <li><Package size={13} aria-hidden /><span>{transportLine(plan, option)}</span></li>
              {price.cancel && <li><Clock size={13} aria-hidden /><span>{price.cancel}</span></li>}
            </ul>
            {change}
          </div>
        </Card>
      )}
      {canChange && changing && (
        <div id={id} className={s.now}>
          {offeredPlacements(plan).length > 1 && <PlanNowPick plan={plan} chosenId={option.placementOptionId} onChoose={onOption} />}
          <SendTransportPick plan={plan} option={option} picks={picks} onPicks={onPicks} />
        </div>
      )}
    </section>
  )
}
