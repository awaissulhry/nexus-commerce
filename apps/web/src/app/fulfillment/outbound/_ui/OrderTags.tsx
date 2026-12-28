'use client'

/**
 * Outbound v2 — an order's tags (P1-wave1 §1b, boards "Order line everywhere"): the channel words ("Amazon IT"; eBay
 * shows "eBay" alone), the fulfilment Tag (FBM · FBA · MCF · Own warehouse), Prime (with an info tip), Business, and
 * Gift on Etsy orders only (the only channel that stores it). Words in `_lib/outboundWords.ts`.
 *
 * Prime / Business / Gift carry an explanation (ui-kit review 2026-12-10): each is a focusable host (`.nds-tag-tip`)
 * named "<tag>: <explanation>" for a screen reader, inside the DS InfoTip, which opens on hover and on keyboard focus.
 * No `title=` alone: a title reaches neither the keyboard nor every screen reader.
 */
import type { ReactNode } from 'react'
import { ORDER_PAYMENT_WORDS, type OrderPayment } from '@nexus/shared/orders'
import type { TagTone } from '@/design-system/primitives'
import { InfoTip, Tag } from '@/design-system/primitives'
import { channelWords, fulfilmentTitle, fulfilmentWord, type FulfilmentInput } from '../_lib/outboundWords'
import s from './orderTags.module.css'

export interface OrderTagsProps {
  channel: string
  market?: string | null
  fulfilment?: FulfilmentInput | null
  prime?: boolean
  business?: boolean
  /** The channel says: not paid yet, or paid at the door. Nothing = paid, or nobody said. */
  payment?: OrderPayment
  /** Shown on Etsy orders only. */
  gift?: boolean
  /** Leave the channel words out (a caller that shows them in its own sub-line). Default: shown. */
  hideChannel?: boolean
  /** A warning of the screen's own (Tracking: Etsy keeps the first number). It stands first and is never shortened. */
  state?: ReactNode
  /** More tags after these. */
  children?: ReactNode
}

export const PRIME_TIP = 'Amazon Prime order: it must ship by the promised date, with a tracked service.'
export const BUSINESS_TIP = 'Amazon Business order: the buyer is a company and may need a VAT invoice.'
export const PAYMENT_TIP: Record<OrderPayment, string> = {
  NOT_PAID: 'The channel says that the money has not come. Look there before you send the parcel.',
  ON_DELIVERY: 'The buyer pays when the parcel arrives. Send it like any other order.',
}
export const GIFT_TIP = 'The buyer marked this Etsy order as a gift.'

/** A Tag with its explanation: reached by Tab, read as "Prime: …", the tip shown on hover and focus. */
export function TipTag({ tone, label, tip }: { tone: TagTone; label: string; tip: string }) {
  return (
    <InfoTip tip={tip}>
      <span className="nds-tag-tip" tabIndex={0} role="note" aria-label={`${label}: ${tip}`}>
        <Tag tone={tone}>{label}</Tag>
      </span>
    </InfoTip>
  )
}

export function OrderTags({ channel, market, fulfilment, prime, business, payment, gift, hideChannel, state, children }: OrderTagsProps) {
  const f = fulfilmentWord(channel, fulfilment)
  return (
    <span className={`nds-cell-tags ${s.tags}`}>
      {payment && <span className={s.state}><TipTag tone={payment === 'NOT_PAID' ? 'warning' : 'neutral'} label={ORDER_PAYMENT_WORDS[payment]} tip={PAYMENT_TIP[payment]} /></span>}
      {state && <span className={s.state}>{state}</span>}
      {!hideChannel && <span>{channelWords(channel, market)}</span>}
      {f && <Tag tone="neutral" className={f.length > 5 ? s.long : s.short} title={fulfilmentTitle(f)}>{f}</Tag>}
      {prime && <TipTag tone="info" label="Prime" tip={PRIME_TIP} />}
      {business && <TipTag tone="neutral" label="Business" tip={BUSINESS_TIP} />}
      {gift && channel === 'ETSY' && <TipTag tone="info" label="Gift" tip={GIFT_TIP} />}
      {children}
    </span>
  )
}
