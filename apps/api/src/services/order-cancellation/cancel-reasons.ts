/**
 * Why an order is cancelled, in each channel's own word. The person picks one of three reasons in the window; a tool writes a
 * sentence. A channel counts "no stock" against the shop, so nothing unknown is ever sent as that. eBay's words and the rule
 * behind all of them: ebay-cancel-reason.ts.
 */
import { mapReasonToEbay } from './ebay-cancel-reason.js'
import type { ShopifyCancelReason } from '../shopify/order-actions.service.js'

export type ChannelReasonAmazon = 'NoInventory' | 'ShippingAddressUndeliverable' | 'BuyerCanceled' | 'CustomerExchange' | 'GeneralAdjustment'

export function mapReasonToAmazon(reason: string | undefined): ChannelReasonAmazon {
  switch (mapReasonToEbay(reason)) {
    case 'OUT_OF_STOCK_OR_CANNOT_FULFILL': return 'NoInventory'
    case 'ADDRESS_ISSUES': return 'ShippingAddressUndeliverable'
    case 'BUYER_ASKED_CANCEL': return 'BuyerCanceled'
  }
  return /exchange/i.test(reason ?? '') ? 'CustomerExchange' : 'GeneralAdjustment'
}

export function mapReasonToShopify(reason: string | undefined): ShopifyCancelReason {
  if (/fraud/i.test(reason ?? '')) return 'FRAUD'
  switch (mapReasonToEbay(reason)) {
    case 'OUT_OF_STOCK_OR_CANNOT_FULFILL': return 'INVENTORY'
    case 'BUYER_ASKED_CANCEL': return 'CUSTOMER'
    case 'ORDER_UNPAID': return 'DECLINED'
  }
  return 'OTHER'
}
