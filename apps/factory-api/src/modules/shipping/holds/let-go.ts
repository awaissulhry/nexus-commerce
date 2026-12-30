import type { FastifyRequest } from 'fastify'
import { DomainError, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { goesWithAYes, HOLDABLE_STATUSES, holdRefusalPath, inForce, type HoldRefusalCode } from '@nexus/factory-domain/shipping/holds/holds'
import { seenOf } from '@nexus/factory-domain/shipping/holds/covers'
import { addedAfterYes, TAKEN_BACK_WORDS } from '@nexus/factory-domain/shipping/holds/system'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { approveTask } from '../../../platform/approvals/tasks'
import { asContext } from '../../../platform/branding/branding'
import { systemContext } from '../../../platform/outbox/system'
import { askCreditForInCommand, holdCreditAgainInCommand, standingYes } from '../../sales/credit/check'
import { piecesOn, readCovers } from '../../sales/credit/covers'
import { standingYesOf, type StandingYes } from '../../sales/credit/yes'
import { assertMay, officeContextOf } from '../access'
import { creditOf } from '../shipments/credit-of'
import { readShipment } from '../store'
import { lockShipmentRow, readHolds, releaseHoldInCommand } from './store'
import { syncSystemHolds } from './system'

/**
 * "Yes, let it go": one press where the app's own hold for credit stands. It is the yes to the credit itself (the request of Home › Approvals, by
 * the person the approval rules name, never by the one who asked), and the hold goes with it: the goods can be packed and leave, and nobody is
 * asked again at the door. When nobody asked yet, or somebody said no before, the app asks first, in the name of whoever asked last or planned the
 * goods. The credit that lets the goods go by itself meanwhile (a payment, a higher limit) needs no yes: the hold just goes.
 * The press says which pieces the page showed: more of them since then, and it is refused (`CHANGED`), for the page to show them first.
 * Undo (`takeYesBack`, whoever said it, while the goods are here): the credit is checked anew, the app holds them again, and a new yes is a new
 * press.
 */

type Shipment = { readonly id: string; readonly number: string; readonly status: string; readonly companyId: string; readonly siteId: string; readonly partyId: string }

/** The goods have not left, and nobody cancelled them. */
export const isHere = (status: string): boolean => (HOLDABLE_STATUSES as readonly string[]).includes(status)

const refused = (code: HoldRefusalCode, message: string, it?: string): DomainError => new DomainError(code === 'NOT_YOUR_YES' ? 'forbidden' : 'conflict', it === undefined ? message : said(message, it), [{ path: holdRefusalPath(code), message }])

const changed = (shipment: Shipment): DomainError => refused('CHANGED', `The pieces on shipment ${shipment.number} changed since this page read them: look again.`, `I capi sulla spedizione ${shipment.number} sono cambiati da quando hai aperto la pagina: guarda di nuovo.`)

/** Who says yes to these goods now, for the page and for the press. */
export async function standingYesFor(caller: CommandCaller, context: OfficeContext, shipment: Shipment): Promise<StandingYes> {
  return caller.withClient((db) => standingYesOf(db, context, { ...creditOf(shipment), siteId: shipment.siteId }, serverClock.now()))
}

/** Whose yes lets the goods go now (null: nobody's). `mine`: the reader's own, which they may take back. */
export interface SaidYes {
  readonly by: string | null
  readonly mine: boolean
}
const saidYes = (caller: CommandCaller, context: OfficeContext, shipment: Shipment): Promise<SaidYes | null> =>
  caller.withClient(async (db) => {
    const yes = await standingYes(db, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId })
    if (!yes) return null
    const who = yes.byId ? await db.user.findUnique({ where: { id: yes.byId }, select: { displayName: true } }) : null
    return { by: who?.displayName ?? null, mine: yes.byId === context.actorId }
  })

export interface LetGoBody {
  readonly note?: string | null | undefined
  /** The pieces the page showed (`seen` of its answer): a yes never covers what nobody saw. */
  readonly seen: string
}

/** POST /shipping/shipments/:shipmentId/holds/:holdId/let-go (approvals.decide, and the approval rule's own person): answers the shipment. */
export async function letGo(request: FastifyRequest, shipmentId: string, holdId: string, body: LetGoBody, stepUp: () => Date, idempotencyKey?: string): Promise<{ context: OfficeContext; shipment: Shipment; said: SaidYes | null }> {
  const context = officeContextOf(request)
  const found = await request.withClient((db) => readShipment(db, shipmentId))
  assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, found)
  const shipment = found!
  const hold = isUuid(holdId) ? (await request.withClient((db) => readHolds(db, [shipment.id]))).find((row) => row.id === holdId) : undefined
  if (!hold) throw new NotFoundError('Hold not found.')
  if (!goesWithAYes({ reason: hold.reason, bySystem: hold.placedById === null })) throw refused('NOT_FOR_A_YES', said(`This hold of shipment ${shipment.number} was placed by a person: it is released, with words.`, `Questo blocco della spedizione ${shipment.number} l’ha messo una persona: si toglie scrivendo perché.`))
  if (!inForce(hold)) {
    // Pressed twice, or somebody else said yes meanwhile: they go, and that is what was asked for.
    const theYes = await saidYes(request, context, shipment)
    if (theYes) return { context, shipment, said: theYes }
    if ((await request.withClient((db) => readHolds(db, [shipment.id]))).some((row) => inForce(row) && goesWithAYes({ reason: row.reason, bySystem: row.placedById === null }))) throw changed(shipment)
    throw refused('NOT_IN_FORCE', `This hold of shipment ${shipment.number} was released already.`, `Questo blocco della spedizione ${shipment.number} è già stato tolto.`)
  }
  if (!isHere(shipment.status)) throw refused('NOT_OPEN', `Shipment ${shipment.number} is ${shipment.status}: its goods wait for nothing.`, `La spedizione ${shipment.number} non aspetta più nulla.`)
  const system = asContext(request, systemContext(context.tenantId, context.requestId))
  const standing = await standingYesFor(request, context, shipment)
  if (standing.view.seen !== body.seen) throw changed(shipment)
  if (!standing.view.may) {
    // Two people in the same moment: the other's yes stands already, and only its hold is not lifted yet. They go, and that is what was asked for.
    if (await saidYes(request, context, shipment)) {
      await syncSystemHolds(system, [shipment.id])
      const theYes = await saidYes(request, context, shipment)
      // More came on it in this moment: the yes does not cover that.
      if (!theYes) throw changed(shipment)
      return { context, shipment, said: theYes }
    }
    const others = standing.view.people
    throw refused('NOT_YOUR_YES', others.length > 0 ? said(`${others.join(', ')} can say yes to shipment ${shipment.number}.`, `Per la spedizione ${shipment.number} può dire di sì: ${others.join(', ')}.`) : said(`Nobody else may say yes to shipment ${shipment.number}: an administrator names somebody in the approval rules, the customer pays, or the limit is raised.`, `Nessun altro può dire di sì alla spedizione ${shipment.number}: un amministratore indica qualcuno nelle regole di approvazione, il cliente paga, oppure si alza il limite.`))
  }
  if (!standing.free) {
    // The code first: a no is not taken back by a press that could not be a yes.
    if (standing.signed) stepUp()
    const task = standing.task ?? (await askFor(system, shipment, standing.askerId!, body.seen))
    if (task) await sayYes(request, shipment, task, body, stepUp, idempotencyKey)
  }
  await syncSystemHolds(system, [shipment.id])
  const theYes = await saidYes(request, context, shipment)
  // More came on it in this moment: the yes does not cover that.
  if (!theYes && seenOf(await request.withClient((db) => piecesOn(db, shipment.id))) !== body.seen) throw changed(shipment)
  // Nothing was asked and nothing lets them go: the approval rules changed in this moment.
  if (!theYes && (await request.withClient((db) => readHolds(db, [shipment.id]))).some((row) => row.id === hold.id && inForce(row))) {
    const message = said(`Nobody else may say yes to shipment ${shipment.number}: an administrator names somebody in the approval rules.`, `Nessun altro può dire di sì alla spedizione ${shipment.number}: un amministratore indica qualcuno nelle regole di approvazione.`)
    throw new DomainError('conflict', message, [{ path: 'credit/NOBODY', message }])
  }
  return { context, shipment, said: theYes }
}

/**
 * POST …/holds/:holdId/let-go/undo: the yes taken back by who said it, before the goods left. It is one yes: the parts that were split off with it are
 * held again too, and `left` says how many of them are not here any more.
 */
export async function takeYesBack(request: FastifyRequest, shipmentId: string, holdId: string, idempotencyKey?: string): Promise<{ context: OfficeContext; shipment: Shipment; left: number }> {
  const context = officeContextOf(request)
  const found = await request.withClient((db) => readShipment(db, shipmentId))
  assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, found)
  const shipment = found!
  const { result } = await command(request, { name: 'shipping.takeYesBack', idempotencyKey, input: { shipmentId, holdId } }, async (tools) => {
    const now = await lockShipmentRow(tools.tx, shipment.id)
    const hold = isUuid(holdId) ? (await readHolds(tools.tx, [shipment.id])).find((row) => row.id === holdId) : undefined
    if (!hold) throw new NotFoundError('Hold not found.')
    // Also while pieces that came after it wait for another one: it is taken back for those it covers.
    const { yes } = await readCovers(tools.tx, shipment.id)
    if (!isHere(now.status)) throw refused('NOT_OPEN', `Shipment ${now.number} is ${now.status}: the goods are not here any more.`, `La merce della spedizione ${now.number} non è più qui.`)
    if (!yes || yes.by !== context.actorId) throw refused('NO_YES_TO_TAKE_BACK', `There is no yes of yours to take back on shipment ${now.number}.`, `Sulla spedizione ${now.number} non c’è un tuo sì da ritirare.`)
    const ids: string[] = []
    let left = 0
    for (const id of await partsUnder(tools, shipment.id, yes.checkId)) {
      const part = await lockShipmentRow(tools.tx, id)
      if (!isHere(part.status)) {
        if (part.status !== 'CANCELLED') left++
        continue
      }
      if (!(await holdCreditAgainInCommand(tools, creditOf(part)))) throw refused('NO_YES_TO_TAKE_BACK', `The credit lets shipment ${now.number} go by itself now: it needs no yes any more. Put it on hold by hand to keep it here.`, `Ora il credito lascia partire la spedizione ${now.number} da solo: non serve più un sì. Per tenerla qui, bloccala a mano.`)
      // What waited beside the yes waits with the rest now: the app places one hold for all of it.
      const waits = (await readHolds(tools.tx, [part.id])).find((row) => inForce(row) && row.placedById === null && addedAfterYes(row.words) !== null)
      if (waits) await releaseHoldInCommand(tools, part, waits, { words: TAKEN_BACK_WORDS, bySystem: true })
      tools.audit({ action: 'shipping.yesTakenBack', recordType: 'Shipment', recordId: part.id, companyId: part.companyId, siteId: part.siteId, before: { holdId, creditCheckId: yes.checkId }, after: { held: true } })
      ids.push(part.id)
    }
    return { ids, left }
  })
  await syncSystemHolds(asContext(request, systemContext(context.tenantId, context.requestId)), result.ids)
  return { context, shipment, left: result.left }
}

/** The shipment, the one it was split from and the ones split from them, as far as they go by this one yes. */
async function partsUnder(tools: CommandTools, shipmentId: string, checkId: string | null): Promise<string[]> {
  const under = async (id: string) => id === shipmentId || (checkId !== null && (await readCovers(tools.tx, id)).yes?.checkId === checkId)
  const found = new Set<string>()
  const look = [shipmentId]
  for (let id = look.pop(); id !== undefined; id = look.pop()) {
    if (found.has(id) || !(await under(id))) continue
    found.add(id)
    const row = await tools.tx.shipment.findUniqueOrThrow({ where: { id }, select: { splitFromId: true, splits: { select: { id: true } } } })
    look.push(...(row.splitFromId ? [row.splitFromId] : []), ...row.splits.map((part) => part.id))
  }
  return [...found].sort()
}

/** The app asks, as a command of its own; null: nothing holds them any more. */
async function askFor(system: CommandCaller, shipment: Shipment, askerId: string, seen: string): Promise<{ id: string; version: number } | null> {
  const { result } = await command(system, { name: 'shipping.askCreditFor', input: { shipmentId: shipment.id, askerId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT 1 FROM "Shipment" WHERE id = ${shipment.id}::uuid FOR UPDATE`
    if (seenOf(await piecesOn(tools.tx, shipment.id)) !== seen) throw changed(shipment)
    const taskId = await askCreditForInCommand(tools, creditOf(shipment), askerId, 'Asked by the app: these goods wait for the credit, and nobody had asked yet or the last answer was no.')
    tools.audit({ action: 'shipping.askCreditFor', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { requestedById: askerId, taskId } })
    return { taskId }
  })
  return result.taskId === null ? null : system.withClient((db) => db.approvalTask.findUniqueOrThrow({ where: { id: result.taskId! }, select: { id: true, version: true } }))
}

async function sayYes(request: FastifyRequest, shipment: Shipment, task: { readonly id: string; readonly version: number }, body: LetGoBody, stepUp: () => Date, idempotencyKey: string | undefined): Promise<void> {
  try {
    await approveTask(request, task.id, { version: task.version, comment: body.note?.trim() || null }, stepUp, idempotencyKey)
  } catch (error) {
    // Two people at once: the other one's yes is the same yes.
    if (error instanceof DomainError && error.code === 'conflict' && (await saidYes(request, officeContextOf(request), shipment))) return
    // More came on it in this moment: the question was asked anew, about all of them.
    if (error instanceof DomainError && error.code === 'conflict' && seenOf(await request.withClient((db) => piecesOn(db, shipment.id))) !== body.seen) throw changed(shipment)
    throw error
  }
}
