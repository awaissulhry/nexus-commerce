/**
 * The withdrawal form of one return, filled in with who bought and what: the PDF is modulo-recesso.service.ts. The buyer is the one
 * of the order's papers (orders/paper-buyer.ts), so a nickname or a mail address Nexus made up never stands on it.
 */
import prisma from '../../db.js'
import { isCompanyOrder } from '../invoice-refusal.js'
import { businessPlace } from '../numbers/period.js'
import { readNumberForBuyer } from '../orders/number-for-buyer.js'
import { PAPER_BUYER_SELECT, paperBuyerOf, streetOf } from '../orders/paper-buyer.js'
import { pieceNames } from '../orders/piece-names.js'
import { buildModuloRecessoPdf } from './modulo-recesso.service.js'

/** Why there is no form for this return; null = there is one. The right to withdraw is for private buyers (art. 3 and 52 of the Italian consumer code). */
export const withdrawalHeld = (order: Parameters<typeof isCompanyOrder>[0] | null | undefined): string | null =>
  !order ? 'There is no order for it yet.' : isCompanyOrder(order) ? 'The buyer is a company. The right to withdraw is for private buyers only, so there is no form.' : null
/** The form is not made: the words say why. */
export class WithdrawalFormRefused extends Error {}

export async function withdrawalFormOf(returnId: string): Promise<{ filename: string; pdf: Buffer } | null> {
  const ret = await prisma.return.findUnique({
    where: { id: returnId },
    select: {
      rmaNumber: true, items: { select: { sku: true, quantity: true, productId: true, orderItemId: true } },
      order: { select: { id: true, channelOrderId: true, purchaseDate: true, deliveredAt: true, amazonMetadata: true, items: { select: { id: true, sku: true, productId: true } }, ...PAPER_BUYER_SELECT } },
    },
  })
  if (!ret) return null
  // A return without its order can still get the form, to fill in by hand.
  const held = ret.order && withdrawalHeld(ret.order)
  if (held) throw new WithdrawalFormRefused(held)
  const buyer = ret.order ? paperBuyerOf(ret.order) : null
  // A return that a channel opened knows its line of the order, not always the product.
  const productOf = (i: (typeof ret.items)[number]) => i.productId ?? ret.order?.items.find((line) => line.id === i.orderItemId || line.sku === i.sku)?.productId ?? ''
  const names = await pieceNames(prisma, ret.items.map(productOf), 'it')
  const town = buyer && [buyer.postalCode, buyer.city, buyer.province && `(${buyer.province})`, buyer.country].filter(Boolean).join(' ')
  const pdf = await buildModuloRecessoPdf({
    rmaNumber: ret.rmaNumber, channelOrderId: ret.order ? await readNumberForBuyer(ret.order) : null, orderDate: ret.order?.purchaseDate ?? null, deliveredAt: ret.order?.deliveredAt ?? null, timeZone: (await businessPlace()).timeZone,
    buyer: { name: buyer?.name ?? null, address: [buyer && streetOf(buyer), town].filter((line): line is string => !!line), email: buyer?.email ?? null },
    items: ret.items.map((i) => ({ sku: i.sku, quantity: i.quantity, productName: names.get(productOf(i))?.any ?? null })),
  })
  return { filename: `modulo-recesso-${ret.rmaNumber ?? returnId.slice(-6)}.pdf`, pdf }
}
