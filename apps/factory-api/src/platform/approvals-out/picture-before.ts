import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { lineDesigns } from '../../modules/sales/configurator/line-designs'

/**
 * A question about a design is about copies of what the order showed that day: its picture and the design of each line. The order can get another one
 * while the question is open, or after the yes: then the answer is for the picture before, and the office asks again. What counts is what is IN the
 * file: a new name on the same picture is no new picture, and the same picture chosen again is not either.
 */

type Client = FactoryClient | CommandTx

export interface AskedRow {
  readonly id: string
  readonly kind: string
  readonly recordType: string
  readonly recordId: string
  readonly createdAt: Date
}

/** One file an order shows now, and since when. */
interface Shown {
  readonly fileId: string
  readonly since: Date | null
}

const FILE = { id: true, seriesId: true, sha256: true, status: true, createdAt: true, supersededAt: true } as const
const rootOf = (file: { readonly id: string; readonly seriesId: string | null }): string => file.seriesId ?? file.id

/** Of these questions: the ones that were not about what their order shows now. A question about something else than a design is never one. */
export async function askedAboutBefore(client: Client, asks: readonly AskedRow[]): Promise<Set<string>> {
  const out = new Set<string>()
  const designs = asks.filter((ask) => (ask.kind === 'ARTWORK' && (ask.recordType === 'SalesOrder' || ask.recordType === 'PortalOrderRequest')) || ((ask.kind === 'ARTWORK' || ask.kind === 'PROOF') && ask.recordType === 'SalesOrderLine'))
  if (designs.length === 0) return out
  const shown = await shownNow(client, designs)
  const named = [...new Set([...shown.values()].flat().map((one) => one.fileId))]
  if (named.length === 0) return out
  const copies = await client.storedFile.findMany({ where: { recordType: 'ApprovalRequest', recordId: { in: designs.map((ask) => ask.id) } }, select: { id: true, recordId: true, sha256: true, sourceFileId: true } })
  // Every version of what is shown: the newest counts, and the same content under an older version is no news.
  const first = await client.storedFile.findMany({ where: { id: { in: named } }, select: FILE })
  const roots = [...new Set(first.map(rootOf))]
  const versions = await client.storedFile.findMany({ where: { OR: [{ id: { in: roots } }, { seriesId: { in: roots } }] }, select: FILE, orderBy: { createdAt: 'asc' } })

  for (const ask of designs) {
    const asked = copies.filter((copy) => copy.recordId === ask.id)
    const isNew = ({ fileId, since }: Shown): boolean => {
      const file = first.find((one) => one.id === fileId)
      if (!file) return (since?.getTime() ?? 0) > ask.createdAt.getTime()
      const series = versions.filter((version) => rootOf(version) === rootOf(file))
      const now = file.supersededAt === null ? file : (series.find((version) => version.supersededAt === null && version.status === 'AVAILABLE') ?? file)
      if (asked.some((copy) => copy.sha256 === now.sha256 || copy.id === now.id || copy.sourceFileId === now.id)) return false
      const cameAt = series.find((version) => version.sha256 === now.sha256)?.createdAt ?? now.createdAt
      return Math.max(cameAt.getTime(), since?.getTime() ?? 0) > ask.createdAt.getTime()
    }
    if ((shown.get(ask.id) ?? []).some(isNew)) out.add(ask.id)
  }
  return out
}

/** What the order of each question shows now: its picture and its lines' designs; a question about one line: that line's design. */
async function shownNow(client: Client, asks: readonly AskedRow[]): Promise<Map<string, Shown[]>> {
  const idsOf = (type: string): string[] => [...new Set(asks.filter((ask) => ask.recordType === type).map((ask) => ask.recordId))]
  const picture = { id: true, pictureFileId: true, pictureSetAt: true } as const
  const requests = idsOf('PortalOrderRequest')
  const drafts = requests.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: requests } }, select: { ...picture, salesOrderId: true } }) : []
  // Asked on a draft that is an order now: what counts is the order's (it took the draft's picture with it, and can have got another since).
  const orderIds = [...new Set([...idsOf('SalesOrder'), ...drafts.flatMap((draft) => (draft.salesOrderId ? [draft.salesOrderId] : []))])]
  const orders = orderIds.length > 0 ? await client.salesOrder.findMany({ where: { id: { in: orderIds } }, select: picture }) : []
  const lineIds = idsOf('SalesOrderLine')
  const lines = orderIds.length + lineIds.length > 0 ? await client.salesOrderLine.findMany({ where: { OR: [{ orderId: { in: orderIds } }, { id: { in: lineIds } }] }, select: { id: true, orderId: true, quoteLineId: true } }) : []
  const designs = await lineDesigns(client, lines)
  const designOfLine = (lineId: string): Shown[] => (designs.has(lineId) ? [{ fileId: designs.get(lineId)!.fileId, since: null }] : [])
  const pictureOf = (row: { readonly pictureFileId: string | null; readonly pictureSetAt: Date | null } | undefined): Shown[] => (row?.pictureFileId ? [{ fileId: row.pictureFileId, since: row.pictureSetAt }] : [])
  const ofOrder = (orderId: string): Shown[] => [...pictureOf(orders.find((order) => order.id === orderId)), ...lines.filter((line) => line.orderId === orderId).flatMap((line) => designOfLine(line.id))]
  return new Map(
    asks.map((ask) => {
      if (ask.recordType === 'SalesOrder') return [ask.id, ofOrder(ask.recordId)] as const
      if (ask.recordType === 'SalesOrderLine') return [ask.id, designOfLine(ask.recordId)] as const
      const draft = drafts.find((one) => one.id === ask.recordId)
      return [ask.id, draft?.salesOrderId ? ofOrder(draft.salesOrderId) : pictureOf(draft)] as const
    }),
  )
}

/** Of these questions, answered yes: the ones whose yes was for the picture before. */
export async function yesesForBefore(client: Client, asks: readonly (AskedRow & { readonly status: string })[]): Promise<Set<string>> {
  return askedAboutBefore(client, asks.filter((ask) => ask.status === 'APPROVED' || ask.status === 'APPROVED_WITH_CHANGES'))
}
