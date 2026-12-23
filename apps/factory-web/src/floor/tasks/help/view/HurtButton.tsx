'use client'

import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useFloorLanguage } from '../../../../lib/floor-words/provider'
import { useT } from '../../../../lib/i18n/provider'
import '../help.css'

/**
 * "Someone is hurt": the one button of the floor that needs nothing — no list of calls, no station, no network, no other request that ends first
 * (../hurt.ts keeps the call on the device and sends it). It is never held. `low`: under what a page is for, beside the number to call.
 */
export function HurtButton({ onPress, low = false, state = null }: { readonly onPress: () => void; readonly low?: boolean; /** How the call of this device stands, in the place of the line under the words. */ readonly state?: string | null | undefined }) {
  const t = useT('floor-help')
  const fw = useFloorWords('floor-help')
  const rtl = useFloorLanguage() === 'ur'
  if (low)
    return (
      <FloorButton size="lg" variant="danger" block data-hurt-button="true" icon={<TriangleAlert />} onClick={onPress}>
        {fw('six.hurt')}
      </FloorButton>
    )
  return (
    <FloorButton size="lg" variant="danger" block className="fw-six-hurt" data-hurt-button="true" icon={<TriangleAlert />} onClick={onPress}>
      <span className="fw-six-hurt-words">
        <span className="fw-six-hurt-title">{fw('six.hurt')}</span>
        <span className="fw-six-hurt-line">{state ?? t('six.hurtLine')}</span>
      </span>
      {rtl ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
    </FloorButton>
  )
}
