'use client'

import { useEffect, useRef, type ReactElement } from 'react'
import { useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { LEAVING_NS } from '../../leaving/model'
import { DEPTH_NAMESPACES, type DepthAbilities } from '../queue/shared/depth'
import { DepthDialog } from '../queue/shared/DepthDialog'
import { creditHoldOf } from './model'
import { useCreditYes } from './use-credit-yes'
import { useShipmentHolds } from './use-holds'
import { CREDIT_NS, CreditYesPart } from './view/CreditYes'

/**
 * The app's own hold for credit of ONE shipment, opened from another page (the order's Shipments row): who asked, who says yes, and the press. The
 * hold gone, it closes and the page reads itself again.
 */
export interface CreditYesDoorProps {
  readonly shipmentId: string
  readonly number: string
  readonly customer?: string
  readonly version: number
  readonly can: DepthAbilities
  readonly onChanged: () => void
  readonly onClose: () => void
}

export function CreditYesDoor(props: CreditYesDoorProps): ReactElement {
  return (
    <WithMessages namespaces={[...DEPTH_NAMESPACES, LEAVING_NS, CREDIT_NS]}>
      <Door {...props} />
    </WithMessages>
  )
}

function Door({ shipmentId, number, customer, version, can, onChanged, onClose }: CreditYesDoorProps): ReactElement {
  const t = useT(CREDIT_NS)
  const { model, actions, holds } = useShipmentHolds(shipmentId, version, can)
  const hold = creditHoldOf(holds)
  const credit = useCreditYes({ id: shipmentId, number, customer }, hold, can.manage, () => {
    actions.onRetry?.()
    onChanged()
  })
  const stood = useRef(false)
  useEffect(() => {
    if (hold) stood.current = true
    else if (holds && stood.current) onClose()
  }, [hold, holds, onClose])
  return (
    <>
      <DepthDialog title={t('title')} subtitle={number} held={null} onGo={onClose} goLabel="" onClose={onClose} problem={null} done={<>{hold?.yes ? <CreditYesPart yes={hold.yes} state={credit.state} actions={credit.actions} /> : holds ? t('refusal.NOT_IN_FORCE') : model.holds.state === 'error' ? t('refusal.failed') : t('reading')}</>} />
      {credit.windows}
    </>
  )
}
