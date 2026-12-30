import { said } from '../../core/errors'
import type { CheckResult } from '../../core/overrides'
import type { Permission } from '../../core/permissions'
import { PARTIES_HOLD } from '../../parties/holds/permissions'
import { PARTIES_BLOCK, PARTIES_MANAGE } from '../../parties/permissions'
import { ORDERS_MANAGE } from './permissions'

/**
 * owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A15, A16, A17, A18 and A11's address; the override kit; the S2 lead's word d3
 * 2026-12-04) — what stopped a new order for its customer is a WARNING a person passes with a reason ("Do it anyway…"), each with the
 * right of the one who may lift it; without that right the stop is `check/<CODE>` (never passed):
 *
 *   PARTY_BLOCKED       A15  the customer is blocked                parties.block (who may lift a block): the block stays
 *   PARTY_ARCHIVED      A15  the customer is archived               parties.manage: the customer is made active again in the same
 *                                                                   command (its required documents stay a stop)
 *   ACCOUNT_ON_HOLD     A16  a hold in force with the company       parties.hold: the hold stays on the band
 *   PO_NUMBER_REQUIRED  A17  its terms want a PO number, none given orders.manage: the order is made without one; the invoice asks
 *                                                                   again (a warning: "Order N: the customer's order number is still to follow")
 *   ADDRESS_LATER       A18  no delivery address (none chosen, no    orders.manage: the order's delivery address follows (its shipTo is
 *                       A11  default one)                          JSON null; the bill-to stays the customer's); the shipment asks for one
 *   INVOICE_ADDRESS_LATER    no invoice address (none chosen, no      orders.manage: the order keeps the customer's name; the invoice
 *                            default one), the delivery address is   asks for the address (it is always the customer's of that day)
 *                            there
 *   ADDRESSES_LATER          neither of the two: one yes for both     orders.manage
 *   SIZES_TO_FOLLOW     A11  a line with its count and not every     orders.manage (owr-s2-ov2b): the line keeps its count with the sizes
 *                       A13  size (./sizes-to-follow.ts)              known so far; the rest follow (the amendment adds them)
 *
 * The office's typed order, its preview, the office Confirm of a customer's order and the order of an accepted quote (ACCOUNT_ON_HOLD,
 * PO_NUMBER_REQUIRED) say them. The import, an inquiry, a replacement and a remake send no override: they refuse as before. Pure.
 */
export const ORDER_STOP_CODES = ['PARTY_BLOCKED', 'PARTY_ARCHIVED', 'ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED', 'ADDRESS_LATER', 'INVOICE_ADDRESS_LATER', 'ADDRESSES_LATER', 'SIZES_TO_FOLLOW' /* owr-s2-ov2b */] as const
export type OrderStopCode = (typeof ORDER_STOP_CODES)[number]

/** The codes an order's command passes after its plan (apps/factory-api platform/overrides passPlanOverrides). */
export const ORDER_PASSABLE: ReadonlySet<string> = new Set(ORDER_STOP_CODES)

/** The right that passes each stop (who may lift it). */
export const ORDER_STOP_RIGHTS: Readonly<Record<OrderStopCode, Permission>> = Object.freeze({
  PARTY_BLOCKED: PARTIES_BLOCK,
  PARTY_ARCHIVED: PARTIES_MANAGE,
  ACCOUNT_ON_HOLD: PARTIES_HOLD,
  PO_NUMBER_REQUIRED: ORDERS_MANAGE,
  ADDRESS_LATER: ORDERS_MANAGE,
  INVOICE_ADDRESS_LATER: ORDERS_MANAGE,
  ADDRESSES_LATER: ORDERS_MANAGE,
  SIZES_TO_FOLLOW: ORDERS_MANAGE, // owr-s2-ov2b (BLOCKS A11, A13)
})

/** Whether the person may pass a stop (the API asks their rights over the customer and the company). */
export type OrderStopMay = (code: OrderStopCode) => boolean

/** Nobody passes (a system act, the import's check). */
export const NOBODY_PASSES: OrderStopMay = () => false

export const ORDER_STOP_WORDS = Object.freeze({
  /** A15: as the refusal said it; an archived customer is made active again by going on. */
  party: (legalName: string, status: 'BLOCKED' | 'ARCHIVED'): string =>
    `${legalName} is ${status.toLowerCase()}: no order is taken from it until it is active again.${status === 'ARCHIVED' ? ' Going on makes it active again.' : ''}`,
  /** A18 / A11: no delivery address chosen and no default one. */
  addressLater: 'The customer has no default delivery address: add one or choose it, or go on and give it later (the shipment asks for it).',
  invoiceAddressLater: 'The customer has no default invoice address: add one or choose it, or go on and give it later (the invoice asks for it).',
  addressesLater: 'The customer has no address yet: add one, or go on and give it later (the shipment asks for the delivery address, the invoice for its own).',
  /** The shipment of an order whose delivery address is still to follow, none chosen. */
  shipToFollows: "The order's delivery address is still to follow: choose one of the customer's addresses.",
  shipToFollowsIt: "L'indirizzo di consegna dell'ordine è ancora da dire: scegli uno degli indirizzi del cliente.",
  /** A17 at the invoice: the order was made without the PO number its customer's terms want. */
  poToFollow: (number: string): string => said(`Order ${number}: the customer's order number is still to follow.`, `Ordine ${number}: il numero d’ordine del cliente deve ancora arrivare.`),
})

/** A stop as the kit's check: passable only by who holds its right. */
export const orderStopCheck = (code: OrderStopCode, words: string, may: OrderStopMay): CheckResult => ({ code, words, overridable: may(code) })
