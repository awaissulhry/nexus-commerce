import type { FactoryClient } from '@nexus/factory-db'
import { yesesForBefore } from '../../../platform/approvals-out/picture-before'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { orderDesignRecords } from '../orders/design-records'

/** A question about a design that the customer said yes to, and what it is about: the whole order, or one of its lines. */
export interface ApprovedDesign {
  readonly requestId: string
  readonly lineId: string | null
  /** When they said yes, and whether it was a yes with changes. */
  readonly saidAt: Date | null
  readonly withChanges: boolean
}

/**
 * The designs of an order that the customer said yes to and that still stand (no yes that the office put back, none for a picture that is changed
 * since): the newest for the whole order and the newest for each line. The file they looked at belongs to the question, so without this nothing on the
 * order shows it again.
 */
export async function approvedDesignsOf(client: FactoryClient, partyId: string, orderId: string): Promise<ApprovedDesign[]> {
  const records = await orderDesignRecords(client, [orderId])
  const yeses = await client.approvalRequest.findMany({
    where: { partyId, kind: { in: ['ARTWORK', 'PROOF'] }, status: { in: ['APPROVED', 'APPROVED_WITH_CHANGES'] }, reversedAt: null, OR: records.where },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, kind: true, recordType: true, recordId: true, status: true, createdAt: true, answeredAt: true },
  })
  if (yeses.length === 0) return []
  const before = await yesesForBefore(client, yeses)
  const newest = new Map<string, ApprovedDesign>()
  for (const yes of yeses) {
    const lineId = yes.recordType === 'SalesOrderLine' ? yes.recordId : null
    if (!before.has(yes.id) && !newest.has(lineId ?? 'order')) newest.set(lineId ?? 'order', { requestId: yes.id, lineId, saidAt: yes.answeredAt, withChanges: yes.status === 'APPROVED_WITH_CHANGES' })
  }
  return [...newest.values()]
}

/** The records of one line: a copy of such a file is about that line alone. */
const OF_A_LINE: ReadonlySet<string> = new Set(['SalesOrderLine', 'PortalOrderRequestLine', 'QuoteLine'])

/**
 * What stands for each line of the order that they said yes to. "Send the design" asks about the whole order with a copy of every line's design, so
 * where a copy comes from says whose it is: a line's design is that line's and no other's (by its source, or by the very same content). Only a design
 * that is no line's is for all of them, and not for a line that was added after the yes. As this customer may open it: its own, shared with it, past
 * the content wall, a priced one only with prices.
 */
export async function approvedPagesOf(client: FactoryClient, partyId: string, orderId: string, designs: readonly ApprovedDesign[], seesPrices: boolean): Promise<{ lineId: string; fileId: string; name: string }[]> {
  if (designs.length === 0) return []
  const all = await client.storedFile.findMany({
    where: { recordType: 'ApprovalRequest', recordId: { in: designs.map((design) => design.requestId) }, partyId, status: 'AVAILABLE', supersededAt: null, visibility: { has: 'PARTNER' }, ...(seesPrices ? {} : { priced: false }) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, recordId: true, originalName: true, sha256: true, sourceFileId: true },
  })
  const walled = all.length > 0 ? await contentWalledFor(client, partyId, all.map((file) => file.id)) : new Set<string>()
  const files = all.filter((file) => !walled.has(file.id))
  if (files.length === 0) return []
  const lines = (await client.salesOrderLine.findMany({ where: { orderId }, select: { id: true, kind: true, createdAt: true }, orderBy: { seq: 'asc' } })).filter((line) => line.kind !== 'FEE')
  const isLine = new Set(lines.map((line) => line.id))
  const sources = new Map((await client.storedFile.findMany({ where: { id: { in: files.flatMap((file) => file.sourceFileId ?? []) } }, select: { id: true, recordType: true, recordId: true } })).map((source) => [source.id, source]))
  const same = await client.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: [...isLine] }, category: 'ARTWORK', status: 'AVAILABLE', sha256: { in: files.map((file) => file.sha256) } }, select: { recordId: true, sha256: true } })

  const stands = new Map<string, { fileId: string; name: string }>()
  const put = (lineId: string, file: (typeof files)[number]) => {
    if (isLine.has(lineId) && !stands.has(lineId)) stands.set(lineId, { fileId: file.id, name: file.originalName })
  }
  let whole: { readonly file: (typeof files)[number]; readonly saidAt: Date | null } | null = null
  // The newest yes first: what it says of a line stands before an older one.
  for (const design of designs) {
    for (const file of files.filter((one) => one.recordId === design.requestId)) {
      if (design.lineId !== null) {
        put(design.lineId, file)
        continue
      }
      const source = file.sourceFileId === null ? undefined : sources.get(file.sourceFileId)
      const about = [...(source?.recordType === 'SalesOrderLine' ? [source.recordId] : []), ...same.filter((row) => row.sha256 === file.sha256).map((row) => row.recordId)]
      for (const lineId of about) put(lineId, file)
      if (about.length === 0 && !(source && OF_A_LINE.has(source.recordType))) whole ??= { file, saidAt: design.saidAt }
    }
  }
  if (whole) for (const line of lines) if (whole.saidAt === null || line.createdAt <= whole.saidAt) put(line.id, whole.file)
  return [...stands].map(([lineId, page]) => ({ lineId, ...page }))
}
