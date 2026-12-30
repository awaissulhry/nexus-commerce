import type { Prisma } from '@nexus/factory-db'
import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { inWords, type Issue } from '@nexus/factory-domain/core/errors'
import { addressUseSaid } from '@nexus/factory-domain/parties/address-approval'
import { LINE_HAS_OPEN_ASK, lineHasOpenAskWords, sameAddress, type LineFieldAsk } from '@nexus/factory-domain/sales/change-requests/line-fields'
import { CHANGE_OR_CANCEL, WAITING_REQUEST_STATUSES } from '@nexus/factory-domain/sales/change-requests/rules'
import { LINE_DETAILS_CHANGED_ACTION, LINE_SHIP_TO_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { lineShipToOf, type LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { CommandTools } from '../../../core/command'
import type { OrderRow, Reader } from './store'

/**
 * A confirmed line's own words and address (session 2 PR 3 of the Owner round 2026-12-17, plan item 8): the customer's note, its material in
 * words and its own delivery address. None of them is a piece or a price, so they never make an amendment: they are written beside one
 * ("Review and save" sends both in one body) or alone, the order's row locked by the caller, each line's note and material one row of the
 * order's history and its address another (both doors read them; the floor's own note is the line's `note`, the amendment's).
 *
 *   the office          `lineDetails` of an amendment (./amend.ts)
 *   an accepted change  what the customer asked of a line as a whole (../change-requests/office.ts)
 *
 * And review 17: an office change of a line the customer has an open ask on is a warning ("Save anyway", LINE_HAS_OPEN_ASK), never a stop.
 */

/** One line's details as they should read; an absent key is unchanged, null clears it (an address: as the order again). */
export interface LineDetails {
  readonly lineId: string
  readonly customerNote?: string | null | undefined
  readonly materialText?: string | null | undefined
  readonly shipTo?: { readonly copy: LineShipTo; readonly addressId: string | null } | null | undefined
}

/** The office's body: the line by its id, or a new line of the same body by its place in `lines`. */
export interface LineDetailsBody {
  readonly lineId?: string | undefined
  readonly newLine?: number | undefined
  readonly customerNote?: string | null | undefined
  readonly materialText?: string | null | undefined
  readonly shipToAddressId?: string | null | undefined
  readonly shipTo?: Parameters<typeof lineShipToOf>[0] | null | undefined
}

export interface PlannedDetails extends Omit<LineDetails, 'lineId'> {
  /** null: a new line (`newLine`: its place in `lines`). */
  readonly lineId: string | null
  readonly newLine: number | null
}

/** What a line says of these parts now. */
export interface DetailsNow {
  readonly customerNote: string | null
  readonly materialText: string | null
  readonly shipTo: Prisma.JsonValue
  readonly shipToAddressId: string | null
}

/** The parts of a change that differ from the line (a blank is none); none of them: there is nothing to write for this line. */
export function movedDetails(change: Pick<LineDetails, 'customerNote' | 'materialText' | 'shipTo'>, now: DetailsNow): { readonly note: boolean; readonly material: boolean; readonly address: boolean } {
  return {
    note: change.customerNote !== undefined && words(change.customerNote) !== now.customerNote,
    material: change.materialText !== undefined && words(change.materialText) !== now.materialText,
    address: change.shipTo !== undefined && (!sameAddress(change.shipTo?.copy ?? null, (now.shipTo ?? null) as LineShipTo | null) || (change.shipTo?.addressId ?? null) !== now.shipToAddressId),
  }
}

const ADDRESS = { id: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true, approvalStatus: true } as const satisfies Prisma.PartyAddressSelect

/**
 * The office's line details checked: the lines of this order still on it, the addresses the customer's own active ones we approved.
 * `details`: only those that say something their line does not say already (a new line's always do).
 */
export async function planLineDetails(db: Reader, order: Pick<OrderRow, 'id' | 'partyId'>, body: readonly LineDetailsBody[], lines: readonly { readonly id?: string | undefined }[] | undefined): Promise<{ readonly details: PlannedDetails[]; readonly issues: Issue[] }> {
  const issues: Issue[] = []
  const rows = new Map((await db.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, seq: true, kind: true, closedShortQuantity: true, customerNote: true, materialText: true, shipTo: true, shipToAddressId: true } })).map((row) => [row.id, row]))
  const wanted = [...new Set(body.flatMap((row) => (row.shipToAddressId ? [row.shipToAddressId] : [])))]
  const addresses = new Map((wanted.length === 0 ? [] : await db.partyAddress.findMany({ where: { id: { in: wanted }, partyId: order.partyId, status: 'ACTIVE', kinds: { has: 'SHIP_TO' } }, select: ADDRESS })).map((row) => [row.id, row]))
  const seen = new Set<string>()
  const details = body.map((row, index): PlannedDetails => {
    const at = `body/lineDetails/${index}`
    const key = row.lineId ?? `new:${row.newLine ?? ''}`
    if ((row.lineId === undefined) === (row.newLine === undefined)) issues.push({ path: at, ...inWords('Name the line, or the new line by its place.', 'Indica la riga, o la riga nuova con il suo posto.') })
    else if (seen.has(key)) issues.push({ path: at, ...inWords('This line is named twice.', 'Questa riga è indicata due volte.') })
    seen.add(key)
    const line = row.lineId === undefined ? null : rows.get(row.lineId)
    if (row.lineId !== undefined && (!line || line.kind === 'FEE')) issues.push({ path: `${at}/lineId`, ...inWords('Not a line of this order.', 'Non è una riga di questo ordine.') })
    else if (line && line.closedShortQuantity !== null) issues.push({ path: `${at}/lineId`, ...inWords(`Line ${line.seq} is taken out: put it back first.`, `La riga ${line.seq} è tolta: prima rimettila.`) })
    if (row.newLine !== undefined && (lines?.[row.newLine] === undefined || lines[row.newLine]!.id !== undefined)) issues.push({ path: `${at}/newLine`, ...inWords('Not a new line of this change.', 'Non è una riga nuova di questa modifica.') })
    let shipTo: LineDetails['shipTo']
    if (row.shipTo && row.shipToAddressId) issues.push({ path: `${at}/shipTo`, ...inWords('Pick an address or type one, not both.', 'Scegli un indirizzo o scrivine uno, non tutti e due.') })
    if (row.shipToAddressId) {
      const address = addresses.get(row.shipToAddressId)
      const waits = address ? addressUseSaid(address.approvalStatus) : inWords('Not an active delivery address of this customer.', 'Non è un indirizzo di consegna attivo di questo cliente.')
      if (waits) issues.push({ path: `${at}/shipToAddressId`, ...waits })
      else shipTo = { copy: lineShipToOf(address!), addressId: address!.id }
    } else if (row.shipTo) shipTo = { copy: lineShipToOf(row.shipTo), addressId: null }
    else if (row.shipTo === null || row.shipToAddressId === null) shipTo = null
    return { lineId: row.lineId ?? null, newLine: row.newLine ?? null, customerNote: row.customerNote, materialText: row.materialText, shipTo }
  })
  const differs = (change: PlannedDetails): boolean => {
    const line = change.lineId === null ? undefined : rows.get(change.lineId)
    return line === undefined || Object.values(movedDetails(change, line)).some(Boolean)
  }
  return { details: details.filter(differs), issues }
}

/** What an accepted change asks of a line as a whole, as it is written. */
export const detailsOfAsk = (ask: LineFieldAsk): LineDetails => ({
  lineId: ask.lineId,
  ...(ask.note !== undefined ? { customerNote: ask.note } : {}),
  ...(ask.materialText !== undefined ? { materialText: ask.materialText } : {}),
  ...(ask.shipTo !== undefined ? { shipTo: ask.shipTo === 'AS_ORDER' ? null : ask.shipTo } : {}),
})

const words = (value: string | null | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/**
 * The details written, only what differs from the line (its version moves, and the order's with it); the lines changed. The caller holds the
 * order's row and checked orders.manage. `quiet`: a line made in this same command (its making is already said).
 */
export async function writeLineDetails(tools: CommandTools, order: Pick<OrderRow, 'id' | 'companyId'>, changes: readonly LineDetails[], options: { readonly reason: string; readonly requestId?: string | null; readonly quiet?: ReadonlySet<string> }): Promise<string[]> {
  if (changes.length === 0) return []
  const { tx, now } = tools
  const rows = new Map((await tx.salesOrderLine.findMany({ where: { orderId: order.id, id: { in: changes.map((change) => change.lineId) } }, select: { id: true, seq: true, customerNote: true, materialText: true, shipTo: true, shipToAddressId: true } })).map((row) => [row.id, row]))
  const changed: string[] = []
  for (const change of changes) {
    const row = rows.get(change.lineId)
    if (!row) continue
    const was = (row.shipTo ?? null) as LineShipTo | null
    const { note, material, address } = movedDetails(change, row)
    if (!note && !material && !address) continue
    // A JSON cell is cleared in SQL (factory-db exports Prisma's types, not its runtime DbNull), its address-book entry with it.
    if (address && !change.shipTo) await tx.$executeRaw`UPDATE "SalesOrderLine" SET "shipTo" = NULL, "shipToAddressId" = NULL WHERE "id" = ${row.id}::uuid`
    await tx.salesOrderLine.update({
      where: { id: row.id },
      data: {
        ...(note ? { customerNote: words(change.customerNote) } : {}),
        ...(material ? { materialText: words(change.materialText) } : {}),
        ...(address && change.shipTo ? { shipTo: change.shipTo.copy as unknown as Prisma.InputJsonObject, shipToAddressId: change.shipTo.addressId } : {}),
        updatedAt: now,
        version: { increment: 1 },
      },
      select: { id: true },
    })
    changed.push(row.id)
    if (options.quiet?.has(row.id)) continue
    const said = { recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, reason: options.reason }
    if (note || material) {
      tools.audit({
        ...said,
        action: LINE_DETAILS_CHANGED_ACTION,
        before: { lineId: row.id, seq: row.seq, ...(note ? { customerNote: row.customerNote } : {}), ...(material ? { materialText: row.materialText } : {}) },
        after: { lineId: row.id, seq: row.seq, ...(note ? { customerNote: words(change.customerNote) } : {}), ...(material ? { materialText: words(change.materialText) } : {}), ...(options.requestId ? { requestId: options.requestId } : {}) },
      })
    }
    // The address is a row of its own, read as `orders.changeShipTo` is: "Deliver to" and the line, never the address (order-log/build).
    if (address) {
      tools.audit({
        ...said,
        action: LINE_SHIP_TO_CHANGED_ACTION,
        before: { lineId: row.id, seq: row.seq, shipTo: was },
        after: { lineId: row.id, seq: row.seq, shipTo: change.shipTo?.copy ?? null, addressId: change.shipTo?.addressId ?? null, ...(options.requestId ? { requestId: options.requestId } : {}) },
      })
    }
  }
  if (changed.length > 0) await tx.salesOrder.update({ where: { id: order.id }, data: { updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  return changed
}

/** Review 17: the warning of an office change of these lines while the customer's change or cancel of them waits for our answer; null: none. */
export async function openAskCheck(db: Reader, orderId: string, lineIds: readonly string[]): Promise<CheckResult | null> {
  if (lineIds.length === 0) return null
  const open = await db.orderChangeRequest.findMany({ where: { orderId, kind: { in: [...CHANGE_OR_CANCEL] }, status: { in: [...WAITING_REQUEST_STATUSES] } }, select: { kind: true, lines: { select: { orderLineId: true } } } })
  if (open.length === 0) return null
  // A cancel of the whole order names no line: it is of every one.
  const whole = open.some((request) => request.kind === 'CANCEL' && request.lines.length === 0)
  const named = new Set(open.flatMap((request) => request.lines.map((line) => line.orderLineId)))
  const touched = lineIds.filter((lineId) => whole || named.has(lineId))
  if (touched.length === 0) return null
  const seqs = (await db.salesOrderLine.findMany({ where: { id: { in: touched } }, select: { seq: true } })).map((line) => line.seq)
  return { code: LINE_HAS_OPEN_ASK, words: lineHasOpenAskWords(seqs).en, said: lineHasOpenAskWords(seqs), overridable: true }
}
