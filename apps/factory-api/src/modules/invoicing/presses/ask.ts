import type { Prisma } from '@nexus/factory-db'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { inWords, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { issueStops } from '@nexus/factory-domain/invoicing/checks'
import { INVOICES_ISSUE, INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { PRESS_REFUSED, mayAskAnother, PRESS_UNDO_SECONDS, pressGoesAt, seenOtherwise, undoSecondsLeft, type SeenSums } from '@nexus/factory-domain/invoicing/presses/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { mapError } from '../../../core/errors'
import { serverClock } from '../../../core/time'
import { passChecks } from '../../../platform/overrides/overrides'
import { draftFromDdtsInCommand, draftPlanOf, scopeOfDdts, type DraftPlan, type DraftScope } from '../from-shipment/draft'
import { readDdts } from '../from-shipment/store'
import { draftFromShipmentInCommand } from '../from-shipment/without-ddt'
import { draftChecks, refusal } from '../issue'
import { assertMay, officeContextOf, officeInvoice, readInvoice, readLines, type InvoiceRow } from '../store'
import { goesThere, linkStops, taxOfficeOf, writeCustomerOnly } from '../tax-office'
import { insertPress, pressViews, problemRows, readPress, type PressProblem, type PressView } from './store'

/**
 * "Invoice and send" (invoices.issue, a fresh code): one press makes the invoice of goods that left (or takes a draft), checks all the issue
 * will check, and keeps the press on the server. Nothing is final yet: the number is taken by the worker when the seconds are over (./go.ts),
 * also when the person closed the page; until then one press takes it back (./undo.ts), and a draft made for it goes with it. Several rows
 * are several commands and ONE moment they go at: a row that cannot go says why, the others go.
 */

export interface GoodsInput {
  readonly ddtIds?: readonly string[] | undefined
  readonly shipmentId?: string | undefined
  readonly salesOrderId?: string | undefined
  readonly invoiceId?: string | undefined
  readonly version?: number | undefined
}

export interface AskInput {
  readonly items: readonly (GoodsInput & { readonly contactId?: string | undefined; readonly seen?: SeenSums | undefined; readonly seenDay?: string | undefined })[]
  readonly mail: boolean
  readonly message?: string | undefined
  /** Left out: as the invoice's own company is linked. False: a person sends it to the customer only. */
  readonly taxOffice?: boolean | undefined
  readonly override?: OverrideInput | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** What is asked, named exactly once. */
function kindOfGoods(goods: GoodsInput, path: string): 'ddts' | 'shipment' | 'draft' {
  const named = [goods.ddtIds !== undefined, goods.shipmentId !== undefined, goods.invoiceId !== undefined].filter(Boolean).length
  if (named !== 1) throw new ValidationError('Name what is invoiced: delivery notes, a shipment, or a draft.', [{ path, ...inWords('One of ddtIds, shipmentId or invoiceId.', 'Scegline uno solo.') }], 'Scegli che cosa fatturi: i DDT, una spedizione, o una bozza.')
  return goods.ddtIds !== undefined ? 'ddts' : goods.shipmentId !== undefined ? 'shipment' : 'draft'
}

export interface GoodsPlan {
  readonly scope: DraftScope
  readonly plan: DraftPlan | null
  readonly draft: InvoiceRow | null
}

/** Whose goods they are and whether the caller may invoice them, read before the command. */
export async function goodsPlan(caller: CommandCaller, goods: GoodsInput, path: string, permission: typeof INVOICES_ISSUE | typeof INVOICES_MANAGE): Promise<GoodsPlan> {
  const context = officeContextOf(caller)
  const kind = kindOfGoods(goods, path)
  if (kind === 'draft') {
    const draft = await officeInvoice(caller, goods.invoiceId!, permission)
    if (draft.status !== 'DRAFT') throw new InvalidStateError(`It has its number already: ${draft.number}.`, `Ha già il suo numero: ${draft.number}.`)
    return { scope: { companyId: draft.companyId, partyId: draft.buyerPartyId }, plan: null, draft }
  }
  let scope: DraftScope | null
  if (kind === 'ddts') {
    const ids = [...new Set(goods.ddtIds)]
    scope = scopeOfDdts(await caller.withClient((db) => readDdts(db, { id: { in: ids } })), ids.length)
  } else {
    const row = isUuid(goods.shipmentId!) ? await caller.withClient((db) => db.shipment.findUnique({ where: { id: goods.shipmentId! }, select: { companyId: true, partyId: true } })) : null
    scope = row
  }
  assertMay(context, INVOICES_VIEW, permission, scope, kind === 'ddts' ? 'DDT' : 'Shipment')
  // A draft is made on the way: the right to make one too.
  if (permission === INVOICES_ISSUE) assertMay(context, INVOICES_VIEW, INVOICES_MANAGE, scope, 'Invoice')
  return { scope: scope!, plan: await draftPlanOf(caller, scope!), draft: null }
}

/** Inside a command: the draft the goods make (or the draft named), as it stands in the transaction. */
export async function draftOfGoods(tools: CommandTools, goods: GoodsInput, known: GoodsPlan): Promise<InvoiceRow> {
  if (known.draft) {
    const current = await readInvoice(tools.tx, known.draft.id)
    if (!current) throw new NotFoundError('Invoice not found.')
    if (current.status !== 'DRAFT') throw new InvalidStateError(`It has its number already: ${current.number}.`, `Ha già il suo numero: ${current.number}.`)
    return current
  }
  const made = goods.ddtIds
    ? await draftFromDdtsInCommand(tools, known.scope, [...new Set(goods.ddtIds)], { ddtIds: goods.ddtIds }, known.plan!, 'invoices.fromDdts')
    : await draftFromShipmentInCommand(tools, { shipmentId: goods.shipmentId!, salesOrderId: goods.salesOrderId }, known.scope, known.plan!)
  return (await readInvoice(tools.tx, made.invoice.id))!
}

const SEEN_CHANGED = 'The sum is another one than you saw: a price or a quantity changed. Look at it again.'

async function askOne(caller: CommandCaller, item: AskInput['items'][number], body: AskInput, index: number, goesAt: Date, idempotencyKey: string | undefined): Promise<string> {
  const path = `body/items/${index}`
  const known = await goodsPlan(caller, item, path, INVOICES_ISSUE)
  const draft = known.draft
  if (draft && item.version === undefined) throw new ValidationError('Say which version of the draft you saw.', [{ path: `${path}/version`, ...inWords('The draft\'s version.', 'Manca la versione della bozza.') }], 'Apri di nuovo la bozza e riprova.')
  const { result } = await command(
    caller,
    { name: 'invoices.askSend', idempotencyKey, input: { ...body, items: [item] }, ...(draft ? { record: { type: 'Invoice' as const, id: draft.id, expectedVersion: item.version } } : {}) },
    async (tools) => {
      const invoice = await draftOfGoods(tools, item, known)
      if (item.seen && seenOtherwise(item.seen, { gross: invoice.grossTotal, goodsLines: (await readLines(tools.tx, invoice.id)).filter((line) => line.kind === 'GOODS').map((line) => line.netAmount) }))
        throw new DomainError('conflict', SEEN_CHANGED, [{ path: 'press/SEEN_CHANGED', message: SEEN_CHANGED }])
      // All the issue will ask, now: a press that could only be refused is not kept, and a draft made for it is not either.
      const checks = await draftChecks(tools.tx, invoice)
      if (item.seenDay && item.seenDay !== checks.issueDate) throw new DomainError('conflict', PRESS_REFUSED.DAY_CHANGED, [{ path: 'press/DAY_CHANGED', message: PRESS_REFUSED.DAY_CHANGED }])
      const split = issueStops(checks.problems)
      if (split.stops.length > 0) throw refusal(checks.problems)
      await passChecks(tools, split.warnings, body.override)
      if (checks.periodLock?.level === 'SOFT' && !body.periodLockOverride) throw new DomainError('conflict', checks.periodLock.words, [{ path: 'period/SOFT_LOCKED', message: checks.periodLock.words }])
      // The company of THIS invoice decides, not the page: left out, it goes to the tax office where that company is linked. A link that does not
      // work now is no "not linked": it is refused in words, before a number is taken, until a person says "to the customer only" (false).
      const way = await taxOfficeOf(tools.tx, invoice.companyId)
      const stops = linkStops(way)
      if (stops && body.taxOffice !== false) throw new DomainError('conflict', PRESS_REFUSED[stops], [{ path: `press/${stops}`, message: PRESS_REFUSED[stops] }])
      const taxOffice = body.taxOffice ?? goesThere(way)
      if (taxOffice) {
        if (!goesThere(way)) throw new ValidationError('This company has no connection to the tax office.', [{ path: 'body/taxOffice', ...inWords('Leave it out: the e-invoice file goes another way.', 'Toglilo: il file della fattura elettronica va per un’altra strada.') }], 'Questa società non ha un collegamento con l’Agenzia delle Entrate.')
      }
      // Written down: a person sent it to the customer only, though the company has a link (one that works, or one that does not now).
      if (body.taxOffice === false && (stops || goesThere(way))) writeCustomerOnly(tools, invoice, way)
      const asked = { day: checks.issueDate, mail: body.mail, taxOffice, ...(item.contactId ? { contactId: item.contactId } : {}), ...(body.message ? { message: body.message } : {}), ...(body.override ? { override: body.override } : {}), ...(body.periodLockOverride ? { periodLockOverride: body.periodLockOverride } : {}) }
      return { pressId: await insertPress(tools, goesAt, { companyId: invoice.companyId, partyId: invoice.buyerPartyId, kind: 'INVOICE_SEND', recordId: invoice.id, recordVersion: invoice.version, madeRecord: draft === null, asked: asked as unknown as Prisma.InputJsonObject }) }
    },
  )
  return result.pressId
}

/** The database's own word that somebody pressed on the same record in the same moment. */
const pressedTwice = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'P2002'
export const TWICE: PressProblem = Object.freeze({ code: 'PRESSED_ALREADY', path: 'press/PRESSED_ALREADY', ...inWords('Somebody pressed on it just now: it is on its way.', 'Qualcuno ha appena premuto: sta partendo.') })

/** The rows before it took so long that this one would have cost them their seconds of Undo. */
export const NO_TIME: PressProblem = Object.freeze({ code: 'NO_TIME', path: 'press/NO_TIME', ...inWords('There was no time for this one: press again.', 'Per questa non c’è stato tempo: premi di nuovo.') })
/** Where an error nobody expected is written down: its row only says that it did not go. */
export type PressLog = (error: unknown) => void

/** Any error as a row's answer, in the words an error page would have had; one nobody expected goes to the log too. */
export function rowProblems(error: unknown, log?: PressLog): PressProblem[] {
  if (pressedTwice(error)) return [TWICE]
  const mapped = mapError(error, 'office')
  if (mapped.unexpected) log?.(error)
  return problemRows(mapped.issues ?? [], mapped.message, mapped.code.toUpperCase())
}

/**
 * Runs each row's own command; whatever stops it is that row's answer, never an error page: the rows before it are kept and go. All rows go
 * at one moment, taken before the first is asked, with room for all of them.
 */
export async function askEach(rows: readonly unknown[], one: (index: number, goesAt: Date) => Promise<string>, log?: PressLog): Promise<{ index: number; pressId: string | null; problems: PressProblem[] }[]> {
  const goesAt = pressGoesAt(serverClock.now(), rows.length)
  const results = []
  for (const index of rows.keys()) {
    if (index > 0 && !mayAskAnother(goesAt, serverClock.now(), rows.length)) {
      results.push({ index, pressId: null, problems: [NO_TIME] })
      continue
    }
    try {
      results.push({ index, pressId: await one(index, goesAt), problems: [] })
    } catch (error) {
      results.push({ index, pressId: null, problems: rowProblems(error, log) })
    }
  }
  return results
}

/** The asked presses as the page reads them, with the seconds of Undo that are left now: the page counts those. */
export async function answerOf(caller: CommandCaller, results: readonly { index: number; pressId: string | null; problems: PressProblem[] }[]): Promise<{ results: { index: number; press: PressView | null; problems: PressProblem[] }[]; waitSeconds: number }> {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const answers = []
    const waits: Date[] = []
    for (const row of results) {
      const press = row.pressId ? await readPress(db, row.pressId) : null
      if (press?.status === 'WAITING') waits.push(press.goesAt)
      answers.push({ index: row.index, press: press ? (await pressViews(db, context, [press], serverClock.now()))[0]! : null, problems: row.problems })
    }
    const first = waits.sort((a, b) => a.getTime() - b.getTime())[0]
    return { results: answers, waitSeconds: first ? undoSecondsLeft(first, serverClock.now(), waits.length) : PRESS_UNDO_SECONDS }
  })
}

/** POST /invoicing/presses/invoices. */
export async function askInvoices(caller: CommandCaller, body: AskInput, idempotencyKey: string | undefined, stepUp: () => void, log?: PressLog) {
  officeContextOf(caller)
  stepUp()
  return answerOf(caller, await askEach(body.items, (index, goesAt) => askOne(caller, body.items[index]!, body, index, goesAt, idempotencyKey ? `${idempotencyKey}:${index}` : undefined), log))
}
