'use client'

/**
 * Outbound v2 — an order's tags (P1-wave1 §1b, boards "Order line everywhere"): the channel words ("Amazon IT"; eBay
 * shows "eBay" alone), the fulfilment Tag (FBM · FBA · MCF · Own warehouse), Prime (with an info tip), Business, and
 * Gift on Etsy orders only (the only channel that stores it). Words in `_lib/outboundWords.ts`.
 */
import type { ReactNode } from 'react'
import { InfoTip, Tag } from '@/design-system/primitives'
import { channelWords, fulfilmentTitle, fulfilmentWord, type FulfilmentInput } from '../_lib/outboundWords'

export interface OrderTagsProps {
  channel: string
  market?: string | null
  fulfilment?: FulfilmentInput | null
  prime?: boolean
  business?: boolean
  /** Shown on Etsy orders only. */
  gift?: boolean
  /** Leave the channel words out (a caller that shows them in its own sub-line). Default: shown. */
  hideChannel?: boolean
  /** More tags after these (a screen's own, e.g. Tracking's Etsy "Cannot change once sent"). */
  children?: ReactNode
}

export const PRIME_TIP = 'Amazon Prime order: it must ship by the promised date, with a tracked service.'
export const BUSINESS_TIP = 'Amazon Business order: the buyer is a company and may need a VAT invoice.'
export const GIFT_TIP = 'The buyer marked this Etsy order as a gift.'

export function OrderTags({ channel, market, fulfilment, prime, business, gift, hideChannel, children }: OrderTagsProps) {
  const f = fulfilmentWord(fulfilment)
  return (
    <span className="nds-cell-tags">
      {!hideChannel && <span>{channelWords(channel, market)}</span>}
      {f && <Tag tone="neutral" title={fulfilmentTitle(f)}>{f}</Tag>}
      {prime && <InfoTip tip={PRIME_TIP}><Tag tone="info">Prime</Tag></InfoTip>}
      {business && <Tag tone="neutral" title={BUSINESS_TIP}>Business</Tag>}
      {gift && channel === 'ETSY' && <Tag tone="info" title={GIFT_TIP}>Gift</Tag>}
      {children}
    </span>
  )
}
