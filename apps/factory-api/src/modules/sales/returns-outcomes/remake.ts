import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { said, inWords, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { fitProblems, remakeHeld, remakeReasonNote, remakeReasonOf, remakeSentWords, type RemakeChannel } from '@nexus/factory-domain/sales/returns-outcomes/rules'
import { SALES_RETURNS_MANAGE } from '@nexus/factory-domain/sales/returns/permissions'
import { RETURN_REASON_LIST, type ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { command, idempotencyKeyFrom, type CommandCaller, type CommandTools } from '../../../core/command'
import { systemCallerOf } from '../../../platform/files/files'
import { dropLinkDraft } from '../../../platform/links/drafts'
import { linkCommand, useLink } from '../../../platform/links/use'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { activeReasonCodes } from '../../../platform/reasons/service'
import { aboveSoldError, answerByFor, createRequestInCommand, planRequest, refuse, type ClaimScope, type ReturnRequestBody } from '../portal-returns/create'
import { claimLinkOf, linkClaim, LINK_CASE_ACTION, scopeOf } from '../portal-returns/link'
import type { Place, Reader } from '../portal-returns/store'
import { officeReturn } from '../returns/access'
import { lockReturn, touchReturn } from '../returns/rma'
import { readLines } from '../returns/store'
import { outcomesOf, type OutcomesView } from './outcomes'
import { REMAKE_ACTION, remakeOf, RETURN_RECORD } from './store'
// B-W2b-368 (XF1:03): the RMA records the customer's wish REMAKE (wave 45's ReturnOutcomeWanted).
import { REMAKE_WISH } from '../returns/outcomes/remake'

/**
 * A remake asked with photos (B-W2b-346; SAL-298 "Remake request with photos"; design links.claim "Remake (made-to-measure
 * fit)": what is wrong with the fit + front and back photos; follow-up RX2:01 the claim link offers Remake; the portal asks
 * a remake as a row's wish, s4 N29: rows asked before by its own door keep `via` PORTAL). Two doors, one record: the RMA, its line for the item, and the audit row
 * `returnsOutcomes.remakeAsked` (the lines it is for, how it came, the fit in words) written in the command that asks it, with
 * event return.remake_asked; B-W2b-368: and the RMA's wish REMAKE (ReturnOutcomeWanted since wave 45).
 *
 *   office  `POST /sales/returns/:returnId/remake` {version, lineIds, fit} on an RMA the office made (REQUESTED, AUTHORISED or
 *           RECEIVED, its lines not decided; once per RMA): sales.returns.manage. The photos are W2a's line photos.
 *   link    `POST /link/claim/remake` {lines, fit, customerRef?, typedName?} on a CLAIM link: checked first (a refusal uses
 *           nothing), the link used in its own command (a counted use), then ONE system command makes the same RMA, drops
 *           the link's draft and notes the case on the link as B-W2b-192's claims do (`portalReturns.linkCase`), so the
 *           link's photos, cases and instructions routes take it. The answer = the claim page and `sent`.
 */

/** One item of what the customer received; its reason is the remake's (the fit). */
export type RemakeLine = Omit<ReturnRequestBody['lines'][number], 'reasonCode' | 'reasonNote'>

export interface RemakeBody {
  readonly lines: readonly RemakeLine[]
  readonly fit: string
  readonly customerRef?: string | null | undefined
}

const issues = (problems: readonly Issue[], words: string): never => {
  throw new ValidationError(problems.length === 1 ? problems[0]!.message : words, problems)
}

/** The audit row and the event of a remake asked (inside the caller's command). */
export function remakeAskedInCommand(tools: CommandTools, rma: { readonly id: string; readonly number: string; readonly companyId: string; readonly siteId: string; readonly partyId: string /* B-SA-004b */ }, lineIds: readonly string[], via: RemakeChannel, fit: string): void {
  tools.audit({ action: REMAKE_ACTION, recordType: RETURN_RECORD, recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, after: { lineIds: [...lineIds], via, fit: fit.trim() } })
  tools.emit({ type: 'return.remake_asked', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, lineIds: [...lineIds], via, partyId: rma.partyId /* B-SA-004b */ } })
}

// ---- the office ------------------------------------------------------------------------------------------------------

/** POST /sales/returns/:returnId/remake */
export async function askRemake(caller: CommandCaller, returnId: string, body: { readonly version: number; readonly lineIds: readonly string[]; readonly fit: string }, idempotencyKey?: string): Promise<{ return: OutcomesView }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const shape = fitProblems(body.fit, 'body/fit')
  if (body.lineIds.length === 0) shape.push({ path: 'body/lineIds', ...inWords('Pick the line (or lines) the remake is for.', 'Scegli la riga (o le righe) da rifare.') })
  if (shape.length > 0) issues(shape, said('The remake cannot be asked like this.', 'Così il rifacimento non si può chiedere.'))
  await command(caller, { name: 'returnsOutcomes.askRemake', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx } = tools
    const rma = await lockReturn(tools, seen.id, body.version, ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED'], 'a remake is asked')
    const held = remakeHeld({ status: rma.status as ReturnStatus, asked: (await remakeOf(tx, rma.id)) !== null })
    if (held) throw new InvalidStateError(held)
    const lines = await readLines(tx, rma.id)
    const problems: Issue[] = []
    for (const [index, lineId] of body.lineIds.entries()) {
      const line = lines.find((entry) => entry.id === lineId)
      if (!line) problems.push({ path: `body/lineIds/${index}`, ...inWords('Not a line of this return.', 'Questa riga non è di questo reso.') })
      else if (body.lineIds.indexOf(lineId) !== index) problems.push({ path: `body/lineIds/${index}`, ...inWords(`Line ${line.seq} is named twice.`, `La riga ${line.seq} è indicata due volte.`) })
      else if (line.disposition !== null) problems.push({ path: `body/lineIds/${index}`, ...inWords(`Line ${line.seq} is decided already.`, `La riga ${line.seq} è già decisa.`) })
      else if (line.creditWithoutReturn) problems.push({ path: `body/lineIds/${index}`, ...inWords(`Line ${line.seq} was credited without the goods: nothing is made again of it.`, `La riga ${line.seq} è stata accreditata senza la merce: non se ne rifà niente.`) })
    }
    if (problems.length > 0) issues(problems, said('Some lines cannot take a remake.', 'Per alcune righe non si può rifare il capo.'))
    await touchReturn(tools, rma, REMAKE_WISH) // B-W2b-368: the wish REMAKE (REQUESTED, AUTHORISED or RECEIVED: remakeHeld above)
    remakeAskedInCommand(tools, rma, body.lineIds, 'OFFICE', body.fit)
    return null
  })
  return { return: await outcomesOf(caller, seen.id) }
}

// ---- the request from outside ---------------------------------------------------------------------------------------

/** The return request a remake makes: one item, the remake's reason, the fit as the customer's words. */
async function requestOf(db: Reader, body: RemakeBody): Promise<{ request: ReturnRequestBody; problems: Issue[] }> {
  const problems = fitProblems(body.fit, 'body/fit')
  if (body.lines.length !== 1) problems.push({ path: 'body/lines', ...inWords('Pick the one item that is made again.', 'Scegli l’unico capo da rifare.') })
  const reasonCode = remakeReasonOf(await activeReasonCodes(db, RETURN_REASON_LIST))
  if (!reasonCode) problems.push({ path: 'body/lines', ...inWords('Remakes cannot be asked now: write to us in the messages.', 'Adesso non si possono chiedere rifacimenti: scriveteci nei messaggi.') })
  const note = remakeReasonNote(body.fit)
  return {
    request: { lines: body.lines.map((line) => ({ ...line, reasonCode: reasonCode ?? '', reasonNote: note })), outcomeWanted: null, customerRef: body.customerRef ?? null, note: body.fit.trim() },
    problems,
  }
}

async function remakeInCommand(tools: CommandTools, place: Place, scope: ClaimScope, request: ReturnRequestBody, fit: string, who: { readonly via: 'LINK'; readonly personId: null; readonly linkId: string }) {
  const made = await createRequestInCommand(tools, place, scope, request, who)
  // B-W2b-368: the request's wish is REMAKE (a request from outside offers REPLACE, REPAIR or CREDIT; the remake sets its own).
  const row = await tools.tx.returnAuthorisation.update({ where: { id: made.returnId }, data: REMAKE_WISH, select: { siteId: true, partyId: true /* B-SA-004b */ } })
  remakeAskedInCommand(tools, { id: made.returnId, number: made.number, companyId: place.companyId, siteId: row.siteId, partyId: row.partyId }, made.lineIds, who.via, fit)
  return made
}

/** POST /link/claim/remake?language= */
export async function linkAskRemake(app: FastifyInstance, request: FastifyRequest, body: RemakeBody & { readonly typedName?: string | null | undefined }, language?: 'it' | 'en') {
  const link = claimLinkOf(request)
  const place: Place = { companyId: link.companyId, partyId: link.partyId }
  const system = systemCallerOf(request)(link.tenantId)
  const now = appClock(app).now()
  const scope = await system.withClient((db) => scopeOf(db, link))
  // Checked before the link is used: a request that cannot go uses nothing.
  const { request: asked, problems } = await system.withClient((db) => requestOf(db, body))
  if (problems.length > 0) issues(problems, said('The remake request cannot be sent like this.', 'Così la richiesta di rifacimento non si può mandare.'))
  const checked = await system.withClient((db) => planRequest(db, place, scope, asked, now))
  if (checked.problems.length > 0) refuse(checked.problems, 'The remake request cannot be sent like this.', 'La richiesta di rifare i capi così non si può mandare.')
  if (checked.aboveSold.length > 0) throw aboveSoldError(checked.aboveSold)
  const key = idempotencyKeyFrom(request)
  const use = await linkCommand(request, { name: 'returnsOutcomes.remakeSubmit', idempotencyKey: key, input: { type: 'REMAKE' } }, async (tools) => {
    const used = await useLink(tools, request, { action: 'submit', typedName: body.typedName ?? null })
    return { evidenceId: used.evidenceId, usesLeft: used.usesLeft }
  })
  const { result } = await commandOn(app, system, { name: 'returnsOutcomes.linkRemake', idempotencyKey: key ? `remake.${createHash('sha256').update(`${link.id}|${key}`).digest('hex').slice(0, 48)}` : undefined, input: { linkId: link.id, ...body } }, async (tools) => {
    const made = await remakeInCommand(tools, place, scope, asked, body.fit, { via: 'LINK', personId: null, linkId: link.id })
    await dropLinkDraft(tools, link.id)
    tools.audit({ action: LINK_CASE_ACTION, recordType: 'OneOffLink', recordId: link.id, companyId: link.companyId, after: { caseType: RETURN_RECORD, caseId: made.returnId, number: made.number, evidenceId: use.result.evidenceId, remake: true } })
    return made
  })
  const answerBy = await system.withClient((db) => answerByFor(db, place.companyId, now))
  const page = await linkClaim(app, request, language)
  return { ...page, link: { ...page.link, usesLeft: use.result.usesLeft }, sent: { type: 'RETURN' as const, id: result.returnId, number: result.ref, answerBy, words: remakeSentWords(result.ref, answerBy) } }
}
