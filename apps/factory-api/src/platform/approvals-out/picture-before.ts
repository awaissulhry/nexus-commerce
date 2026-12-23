import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

type Client = FactoryClient | CommandTx

/**
 * A question about a design is about a copy of the order's picture of that day. The order can get another picture while it is open, or after the yes:
 * then the answer is for the picture before, and the office asks again.
 */

export interface AskedRow {
  readonly kind: string
  readonly recordType: string
  readonly recordId: string
  readonly createdAt: Date
}
export interface OrderPicture {
  readonly fileId: string | null
  readonly setAt: Date | null
}

/** The picture of the orders whose design was asked, and since when: a question asks about a copy of it. */
export async function orderPicturesOf(client: Client, rows: readonly AskedRow[]): Promise<Map<string, OrderPicture>> {
  const out = new Map<string, OrderPicture>()
  const idsOf = (type: string) => [...new Set(rows.filter((row) => row.kind === 'ARTWORK' && row.recordType === type).map((row) => row.recordId))]
  const select = { id: true, pictureFileId: true, pictureSetAt: true } as const
  const requests = idsOf('PortalOrderRequest')
  const drafts = requests.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: requests } }, select: { ...select, salesOrderId: true } }) : []
  // Asked on a draft that is an order now: the picture that counts is the order's (it took the draft's with it, and can have got another since).
  const orders = [...new Set([...idsOf('SalesOrder'), ...drafts.flatMap((row) => (row.salesOrderId ? [row.salesOrderId] : []))])]
  if (orders.length > 0) for (const row of await client.salesOrder.findMany({ where: { id: { in: orders } }, select })) out.set(`SalesOrder:${row.id}`, { fileId: row.pictureFileId, setAt: row.pictureSetAt })
  for (const row of drafts) out.set(`PortalOrderRequest:${row.id}`, (row.salesOrderId ? out.get(`SalesOrder:${row.salesOrderId}`) : undefined) ?? { fileId: row.pictureFileId, setAt: row.pictureSetAt })
  // An order names its picture by one file: when a newer version of that file came, the picture is the newer one, since the day it came.
  const named = [...new Set([...out.values()].flatMap((picture) => (picture.fileId ? [picture.fileId] : [])))]
  const old = named.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: named }, supersededAt: { not: null } }, select: { id: true, seriesId: true } })
  if (old.length === 0) return out
  const newest = await client.storedFile.findMany({ where: { seriesId: { in: old.map((file) => file.seriesId ?? file.id) }, supersededAt: null, status: 'AVAILABLE' }, select: { id: true, seriesId: true, createdAt: true } })
  for (const [key, picture] of out) {
    const before = old.find((file) => file.id === picture.fileId)
    const now = before && newest.find((file) => file.seriesId === (before.seriesId ?? before.id))
    if (now) out.set(key, { fileId: now.id, setAt: picture.setAt && picture.setAt > now.createdAt ? picture.setAt : now.createdAt })
  }
  return out
}

/** The order has another picture since the question went: the customer looks at, or said yes to, the picture before. */
export function pictureMovedSince(row: Pick<AskedRow, 'createdAt'>, picture: OrderPicture | undefined, files: readonly { readonly id: string; readonly sourceFileId: string | null }[]): boolean {
  if (!picture?.fileId || !picture.setAt || picture.setAt.getTime() <= row.createdAt.getTime()) return false
  return !files.some((file) => file.id === picture.fileId || file.sourceFileId === picture.fileId)
}

/** The newest question about this design was answered yes, and it was a yes for the picture before. */
export async function yesForPictureBefore(client: Client, ask: (AskedRow & { readonly id: string; readonly status: string }) | null): Promise<boolean> {
  if (ask?.status !== 'APPROVED') return false
  const picture = (await orderPicturesOf(client, [ask])).get(`${ask.recordType}:${ask.recordId}`)
  if (!picture?.fileId) return false
  return pictureMovedSince(ask, picture, await client.storedFile.findMany({ where: { recordType: 'ApprovalRequest', recordId: ask.id, status: 'AVAILABLE', supersededAt: null }, select: { id: true, sourceFileId: true } }))
}
