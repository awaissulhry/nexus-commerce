/**
 * The withdrawal form of one return, filled in with who bought and what: the PDF is modulo-recesso.service.ts. The buyer is the one
 * of the order's papers (orders/paper-buyer.ts), so a nickname or a mail address Nexus made up never stands on it.
 */
import prisma from '../../db.js'
import { businessPlace } from '../numbers/period.js'
import { PAPER_BUYER_SELECT, paperBuyerOf } from '../orders/paper-buyer.js'
import { pieceNames } from '../orders/piece-names.js'
import { buildModuloRecessoPdf } from './modulo-recesso.service.js'

export async function withdrawalFormOf(returnId: string): Promise<{ filename: string; pdf: Buffer } | null> {
  const ret = await prisma.return.findUnique({
    where: { id: returnId },
    select: {
      rmaNumber: true, items: { select: { sku: true, quantity: true, productId: true } },
      order: { select: { channelOrderId: true, purchaseDate: true, deliveredAt: true, ...PAPER_BUYER_SELECT } },
    },
  })
  if (!ret) return null
  const buyer = ret.order ? paperBuyerOf(ret.order) : null
  const names = await pieceNames(prisma, ret.items.map((i) => i.productId), 'it')
  const town = buyer && [buyer.postalCode, buyer.city, buyer.province && `(${buyer.province})`, buyer.country].filter(Boolean).join(' ')
  const pdf = await buildModuloRecessoPdf({
    rmaNumber: ret.rmaNumber, channelOrderId: ret.order?.channelOrderId ?? null, orderDate: ret.order?.purchaseDate ?? null, deliveredAt: ret.order?.deliveredAt ?? null, timeZone: (await businessPlace()).timeZone,
    buyer: { name: buyer?.name ?? null, address: [buyer?.street, town].filter((line): line is string => !!line), email: buyer?.email ?? null },
    items: ret.items.map((i) => ({ sku: i.sku, quantity: i.quantity, productName: names.get(i.productId ?? '')?.any ?? null })),
  })
  return { filename: `modulo-recesso-${ret.rmaNumber ?? returnId.slice(-6)}.pdf`, pdf }
}
