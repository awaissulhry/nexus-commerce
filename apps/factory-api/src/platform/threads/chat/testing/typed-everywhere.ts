import { newId } from '@nexus/factory-domain/core/ids'
import { ACTION_FACES } from '@nexus/factory-domain/sales/order-log/faces'
import type { Harness } from '../../../auth/sessions/testing/harness'
import { adminOf, planted } from './s3-world'

/**
 * What one person of a customer can write on an order, written on every place of it: the order's name, its note and its number, a line and its own
 * columns, a line asked after Confirm, a change asked for a line, an ask for a file, the names of files, and the history of all of it. The rows are
 * planted (the database's triggers off, its checks on), so a test reads what the answers make of them. Every value is made up.
 */
export interface TypedOn {
  readonly tenantId: string
  readonly companyId: string
  readonly partyId: string
  /** An order, and the sent order it is made from here. */
  readonly orderId: string
  readonly requestId: string
}

export async function typedEverywhere(h: Harness, on: TypedOn, person: { readonly name: string; readonly email: string }, words: string): Promise<{ readonly personId: string }> {
  const admin = <T>(sql: string, values: unknown[] = []): Promise<T[]> => adminOf(h)<T>(sql, values)
  const { tenantId, companyId, partyId, orderId, requestId } = on
  const personId = newId()
  const rows: { sql: string; values: unknown[] }[] = []
  const put = (table: string, values: Record<string, unknown>): string => {
    const all: Record<string, unknown> = { id: newId(), tenantId, ...values }
    const keys = Object.keys(all)
    rows.push({ sql: `INSERT INTO "${table}" (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, values: keys.map((key) => all[key]) })
    return all.id as string
  }
  const idOf = async (sql: string, ...values: unknown[]): Promise<string> => (await admin<{ id: string }>(sql, values))[0]!.id
  const lineId = await idOf(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 ORDER BY seq LIMIT 1`, orderId)
  const requestLineId = await idOf(`SELECT id FROM "PortalOrderRequestLine" WHERE "requestId" = $1 ORDER BY seq LIMIT 1`, requestId)
  const storeAccountId = await idOf(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, tenantId)

  rows.push({ sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience, "partyId", "partnerKind") VALUES ($1, $2, $3, $4, 'ACTIVE', 'PARTNER', $5, 'CUSTOMER')`, values: [personId, tenantId, person.email, person.name, partyId] })
  rows.push({ sql: `UPDATE "PortalOrderRequest" SET subject = $2, note = $2, "customerRef" = $2, "sentById" = $3, "createdById" = $3, "lastEditedById" = $3, "salesOrderId" = $4 WHERE id = $1`, values: [requestId, words, personId, orderId] })
  rows.push({ sql: `UPDATE "SalesOrder" SET "customerRef" = $2 WHERE id = $1`, values: [orderId, words] })
  rows.push({ sql: `UPDATE "SalesOrderLine" SET description = $2, "customerNote" = $2, "materialText" = $2 WHERE "orderId" = $1`, values: [orderId, words] })
  rows.push({ sql: `UPDATE "PortalOrderRequestLine" SET note = $2 WHERE "requestId" = $1`, values: [requestId, words] })
  put('PortalOrderRequestLine', { partyId, requestId, seq: 90, kind: 'DESCRIBED', description: words, garmentType: words.slice(0, 60), colourText: words.slice(0, 60), note: words, quantity: 2 })

  const columnId = put('PartyLineColumn', { partyId, name: 'Made-up column', kind: 'TEXT', seq: 90 })
  put('OrderLineColumnUse', { companyId, partyId, salesOrderId: orderId, columnId, seq: 1 })
  put('OrderLineColumnUse', { companyId, partyId, portalOrderRequestId: requestId, columnId, seq: 1 })
  put('OrderLineOwnValue', { partyId, columnId, salesOrderLineId: lineId, valueText: words })
  put('OrderLineOwnValue', { partyId, columnId, portalOrderRequestLineId: requestLineId, valueText: words })

  const askId = put('OrderLineAsk', { companyId, partyId, orderId, clientKey: `typed-${orderId}`, status: 'ASKED', kind: 'DESCRIBED', description: words, garmentType: words.slice(0, 60), colourText: words.slice(0, 60), quantity: 3, note: words, ownValues: JSON.stringify({ [columnId]: words }), createdById: personId })
  const changeId = put('OrderChangeRequest', { companyId, partyId, orderId, kind: 'CHANGE', reason: words, status: 'OPEN', createdById: personId })
  put('OrderChangeRequestLine', { partyId, requestId: changeId, orderLineId: lineId, quantityBefore: 1, quantity: 1, note: words, materialText: words })
  for (const [recordType, recordId] of [['SalesOrder', orderId], ['PortalOrderRequest', requestId]]) put('CustomerFileAsk', { companyId, partyId, recordType, recordId, what: words, askedById: personId })

  const log = (recordType: string, recordId: string, action: string, before: unknown, after: unknown) =>
    put('AuditLog', { companyId, partyId, audience: 'PARTNER', actorId: personId, action, recordType, recordId, before: JSON.stringify(before), after: JSON.stringify(after), reason: words, requestId: `typed-${action}`.slice(0, 60) })
  // A file of the customer on each of them, one that is there and one it took out.
  for (const [index, [recordType, recordId]] of [['SalesOrder', orderId], ['SalesOrderLine', lineId], ['PortalOrderRequest', requestId], ['PortalOrderRequestLine', requestLineId], ['OrderLineAsk', askId]].entries()) {
    for (const status of ['AVAILABLE', 'REMOVED']) {
      const content = `${newId()}${newId()}`.replaceAll('-', '')
      const fileId = put('StoredFile', { companyId, partyId, recordType, recordId, kind: 'PHOTO', category: index % 2 === 0 ? 'ARTWORK' : null, originalName: `${words}.jpg`, contentType: 'image/jpeg', sizeBytes: 100, sha256: content, storeAccountId, storageKey: `t/${tenantId}/c/${companyId}/2026/${newId()}`, status, visibility: ['OFFICE', 'PARTNER'], scanStatus: 'CLEAN', availableAt: new Date() })
      log('SalesOrder', orderId, 'portalOrders.addFile', null, { fileId })
      if (status === 'REMOVED') log('StoredFile', fileId!, 'portalOrders.removeFile', null, { fileId, fileIds: [fileId] })
    }
  }
  // The history: every act the log can say, with every field a customer's words stand in.
  const said = { what: words, why: words, fileName: `${words}.jpg`, description: words, size: '52', quantity: 3, customerNote: words, materialText: words, seq: 2, label: words, line: words, refuseReason: words }
  for (const [recordType, recordId] of [['SalesOrder', orderId], ['PortalOrderRequest', requestId]]) for (const action of Object.keys(ACTION_FACES)) log(recordType!, recordId!, action, said, said)

  // What we asked the customer about the order, their answer and why it was taken back: the office's log says them.
  const questionId = put('ApprovalRequest', { companyId, partyId, recordType: 'SalesOrder', recordId: orderId, kind: 'ARTWORK', question: words, answer: words, status: 'APPROVED_WITH_CHANGES', dueAt: new Date(), typedName: person.name })
  log('ApprovalRequest', questionId, 'partners.approvals.ask', null, { kind: 'ARTWORK' })
  log('ApprovalRequest', questionId, 'approvalsOut.answer', null, { status: 'APPROVED_WITH_CHANGES', typedName: person.name })

  put('RecordFollower', { recordType: 'SalesOrder', recordId: orderId, userId: personId, partyId, reason: 'ADDED' })
  await planted(h, rows)
  return { personId }
}
