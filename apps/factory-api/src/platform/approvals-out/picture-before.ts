import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { cutPagesOf, isPageOf } from '../../modules/production/print-start/cut-pages'
import { designOf, orderLinesArtwork } from '../../modules/sales/configurator/line-designs'

/**
 * A question about a design is about copies of what the order showed that day: its picture and the design of each line. The order can get another one
 * while the question is open: then nobody says yes to it any more. Or after the yes: then that was for the picture before. Both times the office asks again. What counts is what is IN the
 * file: a new name on the same picture is no new picture, and the same picture chosen again is not either.
 *
 * An OPEN question is held only when something it SHOWED is not shown any more. A design that only came in addition (the fifth of five suits) leaves it
 * open: it needs a question of its own, and after the yes the office reads that.
 */

type Client = FactoryClient | CommandTx

export interface AskedRow {
  readonly id: string
  readonly kind: string
  readonly recordType: string
  readonly recordId: string
  readonly createdAt: Date
  readonly status: string
}

/** One file an order shows now, and since when; a line's: its other drawings too (null: the order's picture, of which the one before is not kept). */
interface Shown {
  readonly fileId: string
  readonly since: Date | null
  readonly others: readonly string[] | null
}

/** What an order shows, and the records whose files are that order's own (itself and its lines). */
interface Shows {
  readonly shown: readonly Shown[]
  readonly own: ReadonlySet<string>
}
const NOTHING: Shows = { shown: [], own: new Set() }

const FILE = { id: true, seriesId: true, sha256: true, status: true, createdAt: true, supersededAt: true, sourceFileId: true } as const
const rootOf = (file: { readonly id: string; readonly seriesId: string | null }): string => file.seriesId ?? file.id

/** Of these questions: the ones that were not about what their order shows now. A question about something else than a design is never one. */
export async function askedAboutBefore(client: Client, asks: readonly AskedRow[]): Promise<Set<string>> {
  const out = new Set<string>()
  const designs = asks.filter((ask) => (ask.kind === 'ARTWORK' && (ask.recordType === 'SalesOrder' || ask.recordType === 'PortalOrderRequest')) || ((ask.kind === 'ARTWORK' || ask.kind === 'PROOF') && ask.recordType === 'SalesOrderLine'))
  if (designs.length === 0) return out
  const shown = await shownNow(client, designs)
  const named = [...new Set([...shown.values()].flatMap((one) => one.shown.map((file) => file.fileId)))]
  const others = [...new Set([...shown.values()].flatMap((one) => one.shown.flatMap((file) => file.others ?? [])))].filter((id) => !named.includes(id))
  if (named.length === 0) return out
  const copies = await client.storedFile.findMany({ where: { recordType: 'ApprovalRequest', recordId: { in: designs.map((ask) => ask.id) } }, select: { id: true, recordId: true, sha256: true, sourceFileId: true } })
  // Every version of what is shown: the newest counts, and the same content under an older version is no news.
  const first = await client.storedFile.findMany({ where: { id: { in: [...named, ...others] } }, select: FILE })
  const roots = [...new Set(first.filter((file) => named.includes(file.id)).map(rootOf))]
  const versions = await client.storedFile.findMany({ where: { OR: [{ id: { in: roots } }, { seriesId: { in: roots } }] }, select: FILE, orderBy: { createdAt: 'asc' } })
  const copied = [...new Set(versions.flatMap((version) => (version.sourceFileId ? [version.sourceFileId] : [])))]
  // A page that was taken out of the drawing they said yes to is that drawing: nothing new (production/print-start/pages.ts).
  const cutFrom = await cutPagesOf(client, named)
  const came = [...copied, ...[...cutFrom.values()].map((page) => page.from)]
  const sources = came.length > 0 ? await client.storedFile.findMany({ where: { id: { in: came } }, select: { id: true, recordType: true, recordId: true, createdAt: true } }) : []

  for (const ask of designs) {
    const asked = copies.filter((copy) => copy.recordId === ask.id)
    const { shown: files, own } = shown.get(ask.id) ?? NOTHING
    const isCopyOf = (copy: (typeof asked)[number], file: { readonly id: string; readonly sha256: string | null }): boolean => copy.sha256 === file.sha256 || copy.id === file.id || copy.sourceFileId === file.id || isPageOf(cutFrom.get(file.id), copy)
    const seriesOf = (file: (typeof first)[number]) => versions.filter((version) => rootOf(version) === rootOf(file))
    const nowOf = (file: (typeof first)[number]) => (file.supersededAt === null ? file : (seriesOf(file).find((version) => version.supersededAt === null && version.status === 'AVAILABLE') ?? file))
    const isNew = ({ fileId, since }: Shown): boolean => {
      const file = first.find((one) => one.id === fileId)
      if (!file) return (since?.getTime() ?? 0) > ask.createdAt.getTime()
      const [series, now] = [seriesOf(file), nowOf(file)]
      if (asked.some((copy) => isCopyOf(copy, now))) return false
      const same = series.find((version) => version.sha256 === now.sha256) ?? now
      // One drawing for several lines: the copy on the second line is as old as the one it was made of, on this same order. A copy of a file from
      // somewhere else (another order's) is new here.
      const source = sources.find((one) => one.id === same.sourceFileId && own.has(`${one.recordType}:${one.recordId}`))
      // A page is as old as the drawing it was taken out of: that somebody chose it today is no new picture.
      const drawing = sources.find((one) => one.id === cutFrom.get(now.id)?.from)
      const cameAt = drawing ? drawing.createdAt : source && source.createdAt < same.createdAt ? source.createdAt : same.createdAt
      return Math.max(cameAt.getTime(), since?.getTime() ?? 0) > ask.createdAt.getTime()
    }
    // What the question showed and the order does not show any more: another picture of the order, or another drawing on the same line.
    const tookAPlace = ({ fileId, others }: Shown): boolean => {
      const own = first.find((one) => one.id === fileId)
      const before = [...first.filter((one) => others?.includes(one.id)), ...(own ? seriesOf(own) : [])]
      if (asked.some((copy) => before.some((file) => isCopyOf(copy, file)))) return true
      return others === null && asked.some((copy) => !files.some((one) => first.some((file) => file.id === one.fileId && isCopyOf(copy, nowOf(file)))))
    }
    const news = files.filter(isNew)
    if (ask.status === 'OPEN' ? news.some(tookAPlace) : news.length > 0) out.add(ask.id)
  }
  return out
}

/** What the order of each question shows now: its picture and its lines' designs (a line that was taken out shows none); a question about one line: that line's design. */
async function shownNow(client: Client, asks: readonly AskedRow[]): Promise<Map<string, Shows>> {
  const idsOf = (type: string): string[] => [...new Set(asks.filter((ask) => ask.recordType === type).map((ask) => ask.recordId))]
  const picture = { id: true, pictureFileId: true, pictureSetAt: true } as const
  const requests = idsOf('PortalOrderRequest')
  const drafts = requests.length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: requests } }, select: { ...picture, salesOrderId: true } }) : []
  const lineIds = idsOf('SalesOrderLine')
  const asked = lineIds.length > 0 ? await client.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } }) : []
  // Asked on a draft that is an order now: what counts is the order's (it took the draft's picture with it, and can have got another since).
  const orderIds = [...new Set([...idsOf('SalesOrder'), ...drafts.flatMap((draft) => (draft.salesOrderId ? [draft.salesOrderId] : [])), ...asked.map((line) => line.orderId)])]
  const orders = orderIds.length > 0 ? await client.salesOrder.findMany({ where: { id: { in: orderIds } }, select: picture }) : []
  const lines = orderIds.length > 0 ? await client.salesOrderLine.findMany({ where: { orderId: { in: orderIds } }, select: { id: true, orderId: true, quoteLineId: true, takenOut: true } }) : []
  const drawings = await orderLinesArtwork(client, lines.filter((line) => !line.takenOut))
  const designOfLine = (lineId: string): Shown[] => {
    const all = drawings.get(lineId) ?? []
    const design = designOf(all)
    return design ? [{ fileId: design.fileId, since: null, others: all.filter((file) => file !== design).map((file) => file.fileId) }] : []
  }
  const pictureOf = (row: { readonly pictureFileId: string | null; readonly pictureSetAt: Date | null } | undefined): Shown[] => (row?.pictureFileId ? [{ fileId: row.pictureFileId, since: row.pictureSetAt, others: null }] : [])
  const linesOf = (orderId: string) => lines.filter((line) => line.orderId === orderId)
  const ownOf = (orderId: string) => new Set([`SalesOrder:${orderId}`, ...linesOf(orderId).map((line) => `SalesOrderLine:${line.id}`)])
  const ofOrder = (orderId: string): Shows => ({ shown: [...pictureOf(orders.find((order) => order.id === orderId)), ...linesOf(orderId).flatMap((line) => designOfLine(line.id))], own: ownOf(orderId) })
  return new Map(
    asks.map((ask) => {
      if (ask.recordType === 'SalesOrder') return [ask.id, ofOrder(ask.recordId)] as const
      if (ask.recordType === 'SalesOrderLine') return [ask.id, { shown: designOfLine(ask.recordId), own: ownOf(asked.find((line) => line.id === ask.recordId)?.orderId ?? '') }] as const
      const draft = drafts.find((one) => one.id === ask.recordId)
      return [ask.id, draft?.salesOrderId ? ofOrder(draft.salesOrderId) : { shown: pictureOf(draft), own: new Set<string>() }] as const
    }),
  )
}

/** Of these questions, still open: the ones that take no answer any more, for what they show is not what the order shows. They wait for the office's "Ask again". */
export async function openAboutBefore(client: Client, asks: readonly AskedRow[]): Promise<Set<string>> {
  return askedAboutBefore(client, asks.filter((ask) => ask.status === 'OPEN'))
}

/** Of these tasks of a customer: the ones that ask for a yes to such a question. Nobody can do them now: no badge, and no mail reminds of them. */
export async function tasksAboutBefore(client: Client, tasks: readonly { readonly id: string; readonly recordType: string; readonly recordId: string }[]): Promise<Set<string>> {
  const asking = tasks.filter((task) => task.recordType === 'ApprovalRequest')
  if (asking.length === 0) return new Set()
  const asks = await client.approvalRequest.findMany({ where: { id: { in: asking.map((task) => task.recordId) }, status: 'OPEN', kind: { in: ['ARTWORK', 'PROOF'] } }, select: { id: true, kind: true, status: true, recordType: true, recordId: true, createdAt: true } })
  const before = await openAboutBefore(client, asks)
  return new Set(asking.filter((task) => before.has(task.recordId)).map((task) => task.id))
}

/** Of these questions, answered yes: the ones whose yes was for the picture before. */
export async function yesesForBefore(client: Client, asks: readonly AskedRow[]): Promise<Set<string>> {
  return askedAboutBefore(client, asks.filter((ask) => ask.status === 'APPROVED' || ask.status === 'APPROVED_WITH_CHANGES'))
}
