import type { FastifyInstance, FastifyRequest } from 'fastify'
import { said, inWords, InvalidStateError, NotFoundError, ValidationError, saidAlways } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { FACTORY_TOOK_OUT_WORDS, putBackHeld, returnRequestProblems, rowHeld, type RequestLine, type RowWish } from '@nexus/factory-domain/sales/portal-returns/rules'
import type { ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { StaleVersionError, type CommandTools } from '../../../core/command'
import { lockSold } from '../returns/returnable'
import { changeRowInCommand, planAddedRows, putBackInCommand, takeOutInCommand, TAKE_OUT_REASON_MAX, tenantOf, touchReturn, writeAddedRows } from '../returns/rma'
import { rowRemakeInCommand } from '../returns/row-remake'
import { LINE_COLUMNS } from '../returns/store'
import { assertMayRequest, portalReader, type PortalReader } from './access'
import { aboveSoldError, refuse } from './create'
import { asPerson, heldReturn, portalReturn } from './portal'
import { RETURN_RECORD, type CaseRma } from './store'

/**
 * s4 (N28, N29; plan-server S6): the customer's rows of a request after it was sent, while it waits for the factory (REQUESTED).
 *
 *   POST  /portal/returns/:returnId/lines {version, lines}                      rows added (sold items or FREE rows, each with
 *                                                                               its wish); answers the new rows' ids in order
 *   PATCH /portal/returns/:returnId/lines/:lineId {version, quantity?, reasonCode?, reasonNote?, serial?, description? (a FREE
 *                                                                               row's words), wish?}
 *   POST  /portal/returns/:returnId/lines/:lineId/take-out {version, reason?}   taken out (never deleted; never the last live row)
 *   POST  /portal/returns/:returnId/lines/:lineId/put-back {version}            back on the request: only a row a person of the
 *                                                                               customer took out; the factory's says why not
 *
 * Who: a portal person who may ask (assertMayRequest), on a return of THEIR company and party (heldReturn: another's is "Return
 * not found.", the brand wall), a line of THAT return (findFirst {id, returnId}: another's is "Return line not found."). When:
 * REQUESTED only (rowHeld's words otherwise: after the factory said yes, only photos and the amount). Each write is ONE command in
 * the tenant's office scope as the person (portal.ts asPerson): the advisory locks of what a sold row names first, then the RMA
 * FOR UPDATE at the version the page read (as portalCancelReturn: never the office's lockReturn, whose words name the office's
 * number), the row work shared with the office (returns/rma.ts), the RMA's version moved; every audit says byPartner; event
 * `return.lines_changed` ADDED / CHANGED / REMOVED / PUT_BACK. Taking a row out first withdraws its amounts in force with the
 * fixed words (returns/amounts-store.ts withdrawInCommand, act ROW_TAKEN_OUT). The answer is the return as the customer reads it.
 */

export interface PortalRowsBody {
  readonly version: number
  readonly lines: readonly RequestLine[]
}

export interface PortalRowChange {
  readonly version: number
  readonly quantity?: number | undefined
  readonly reasonCode?: string | undefined
  readonly reasonNote?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly description?: string | undefined
  readonly wish?: RowWish | null | undefined
}

/** The portal's words for the last live row (the office says "cancel the return"). */
const LAST_ROW_WORDS = saidAlways('The last row of a request is never taken out: cancel the request instead.', 'L’ultima riga di una richiesta non si toglie: annullate la richiesta.')

/** The return of the person's company and party, in a state whose rows change (REQUESTED), else the held words. */
async function heldRows(reader: PortalReader, returnId: string): Promise<CaseRma> {
  assertMayRequest(reader)
  const seen = await heldReturn(reader, returnId)
  const held = rowHeld(seen.status as ReturnStatus)
  if (held) throw new InvalidStateError(held.en, held.it)
  return seen
}

/** The RMA FOR UPDATE, still REQUESTED, at the version the page read. */
async function lockRequest(tools: Pick<CommandTools, 'tx'>, seen: CaseRma, version: number): Promise<void> {
  const [locked] = await tools.tx.$queryRaw<{ version: number; status: ReturnStatus }[]>`SELECT "version", "status"::text AS "status" FROM "ReturnAuthorisation" WHERE "id" = ${seen.id}::uuid FOR UPDATE`
  if (!locked) throw new NotFoundError('Return not found.', 'Il reso non si trova.')
  const held = rowHeld(locked.status)
  if (held) throw new InvalidStateError(held.en, held.it)
  if (locked.version !== version) throw new StaleVersionError(RETURN_RECORD, seen.id, locked.version, version)
}

/** The line of THIS return (another's, or an unknown id: "Return line not found."). */
async function lineOf(tools: Pick<CommandTools, 'tx'>, seen: CaseRma, lineId: string) {
  const line = isUuid(lineId) ? await tools.tx.returnLine.findFirst({ where: { id: lineId, returnId: seen.id }, select: LINE_COLUMNS }) : null
  if (!line) throw new NotFoundError('Return line not found.', 'La riga del reso non si trova.')
  return line
}

/** The taken-out rows among `lines` that the FACTORY took out (no person of the customer's own did): the customer never puts them back. */
export async function factoryTookOut(db: Pick<CommandTools['tx'], 'user'>, partyId: string, lines: readonly { readonly id: string; readonly removedAt: Date | null; readonly removedById: string | null }[]): Promise<Set<string>> {
  const out = lines.filter((line) => line.removedAt !== null)
  const removers = [...new Set(out.flatMap((line) => (line.removedById ? [line.removedById] : [])))]
  const yours = removers.length ? new Set((await db.user.findMany({ where: { id: { in: removers }, partyId }, select: { id: true } })).map((row) => row.id)) : new Set<string>()
  return new Set(out.filter((line) => line.removedById === null || !yours.has(line.removedById)).map((line) => line.id))
}

const announce = (tools: Pick<CommandTools, 'emit'>, seen: CaseRma, change: 'ADDED' | 'CHANGED' | 'REMOVED' | 'PUT_BACK', lineIds: readonly string[]) =>
  tools.emit({ type: 'return.lines_changed', subject: seen.id, companyId: seen.companyId, siteId: seen.siteId, payload: { returnId: seen.id, number: seen.number, change, lineIds: [...lineIds], partyId: seen.partyId } })

const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/** POST /portal/returns/:returnId/lines */
export async function portalAddRows(app: FastifyInstance, request: FastifyRequest, returnId: string, body: PortalRowsBody, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const seen = await heldRows(reader, returnId)
  const shape = returnRequestProblems({ lines: body.lines })
  if (shape.length > 0) refuse(shape, 'These rows cannot be added like this.', 'Queste righe così non si possono aggiungere.')
  const { result } = await asPerson(app, request, reader, { name: 'portalReturns.addRows', idempotencyKey, input: { returnId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const tenantId = tenantOf(tools)
    const sold = body.lines.filter((line) => line.kind !== 'FREE')
    await lockSold(tools.tx, tenantId, sold.map((line) => ({ invoiceLineId: line.invoiceLineId ?? null, salesOrderLineId: line.salesOrderLineId ?? null, size: blank(line.size) })))
    await lockRequest(tools, seen, body.version)
    const theirs = await factoryTookOut(tools.tx, seen.partyId, await tools.tx.returnLine.findMany({ where: { returnId: seen.id, removedAt: { not: null } }, select: { id: true, removedAt: true, removedById: true } }))
    // A sold item's words are the sold line's; a FREE row keeps its own (as the request's window, create.ts planRequest).
    const { planned, free, problems, aboveSold } = await planAddedRows(tools, seen, body.lines.map((line) => ({ ...line, description: line.kind === 'FREE' ? line.description : null, batchNumber: null })), { partyId: seen.partyId } /* FR-1h: the customer's own sight */, (twinId) => (theirs.has(twinId) ? said(FACTORY_TOOK_OUT_WORDS.en, FACTORY_TOOK_OUT_WORDS.it) : null))
    if (problems.length > 0) refuse(problems, 'These rows cannot be added like this.', 'Queste righe così non si possono aggiungere.')
    if (aboveSold.length > 0) throw aboveSoldError(aboveSold)
    await lockSold(tools.tx, tenantId, planned.map((line) => line.key))
    const lineIds = await writeAddedRows(tools, seen, planned, free, reader.session.userId, { byPartner: true })
    await rowRemakeInCommand(tools, seen.id, 'PORTAL') // review #17
    await touchReturn(tools, seen)
    announce(tools, seen, 'ADDED', lineIds)
    return { lineIds }
  })
  return { ...(await portalReturn(app, request, returnId)), lineIds: result.lineIds }
}

/** PATCH /portal/returns/:returnId/lines/:lineId */
export async function portalChangeRow(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string, body: PortalRowChange, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const seen = await heldRows(reader, returnId)
  await asPerson(app, request, reader, { name: 'portalReturns.changeRow', idempotencyKey, input: { returnId, lineId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const current = await lineOf(tools, seen, lineId)
    // A sold item says what it is in the sold line's words; a FREE row's words are the customer's own (they change them here).
    if (body.description !== undefined && current.kind !== 'FREE') throw new ValidationError('A delivered item keeps its own words: say more in the note.', [{ path: 'body/description', ...inWords('A delivered item keeps its own words: say more in the note.', 'Un articolo consegnato tiene il suo nome: scrivete il resto nella nota.') }])
    if (current.kind === 'SOLD') await lockSold(tools.tx, tenantOf(tools), [{ invoiceLineId: current.invoiceLineId, salesOrderLineId: current.salesOrderLineId, size: current.size }])
    await lockRequest(tools, seen, body.version)
    // "Put it back first" is no answer to the customer on a row the factory took out.
    if ((await factoryTookOut(tools.tx, seen.partyId, [await lineOf(tools, seen, current.id)])).has(current.id)) throw new InvalidStateError(FACTORY_TOOK_OUT_WORDS.en, FACTORY_TOOK_OUT_WORDS.it)
    await changeRowInCommand(tools, seen, current, body, { via: 'PORTAL', byPartner: true })
    await touchReturn(tools, seen)
    announce(tools, seen, 'CHANGED', [current.id])
    return null
  })
  return portalReturn(app, request, returnId)
}

/** POST /portal/returns/:returnId/lines/:lineId/take-out */
export async function portalTakeOutRow(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string, body: { readonly version: number; readonly reason?: string | null | undefined }, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const seen = await heldRows(reader, returnId)
  const reason = blank(body.reason)
  if (reason && reason.length > TAKE_OUT_REASON_MAX) refuse([{ path: 'body/reason', ...inWords(`At most ${TAKE_OUT_REASON_MAX} characters.`, `Al massimo ${TAKE_OUT_REASON_MAX} caratteri.`) }], 'The row cannot be taken out like this.', 'Questa riga così non si può togliere.')
  await asPerson(app, request, reader, { name: 'portalReturns.takeOutRow', idempotencyKey, input: { returnId, lineId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const current = await lineOf(tools, seen, lineId)
    await lockRequest(tools, seen, body.version)
    await takeOutInCommand(tools, seen, current.id, reason, { actorId: reader.session.userId, byPartner: true, lastRowWords: LAST_ROW_WORDS })
    await touchReturn(tools, seen)
    announce(tools, seen, 'REMOVED', [current.id])
    return null
  })
  return portalReturn(app, request, returnId)
}

/** POST /portal/returns/:returnId/lines/:lineId/put-back */
export async function portalPutBackRow(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const seen = await heldRows(reader, returnId)
  await asPerson(app, request, reader, { name: 'portalReturns.putBackRow', idempotencyKey, input: { returnId, lineId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const current = await lineOf(tools, seen, lineId)
    // review #12: the advisory locks of what a sold row names first (the sums read below hold until the commit), then the RMA.
    if (current.kind === 'SOLD') await lockSold(tools.tx, tenantOf(tools), [{ invoiceLineId: current.invoiceLineId, salesOrderLineId: current.salesOrderLineId, size: current.size }])
    await lockRequest(tools, seen, body.version)
    const locked = await lineOf(tools, seen, current.id)
    const heldBack = locked.removedAt === null ? null : putBackHeld(!(await factoryTookOut(tools.tx, seen.partyId, [locked])).has(locked.id))
    if (heldBack) throw new InvalidStateError(heldBack.en, heldBack.it)
    await putBackInCommand(tools, seen, locked, { actorId: reader.session.userId, byPartner: true, via: 'PORTAL' })
    await touchReturn(tools, seen)
    announce(tools, seen, 'PUT_BACK', [current.id])
    return null
  })
  return portalReturn(app, request, returnId)
}
