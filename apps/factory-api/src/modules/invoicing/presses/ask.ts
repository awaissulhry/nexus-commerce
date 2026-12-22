import type { Prisma } from '@nexus/factory-db'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { DomainError, InvalidStateError, isDomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { inItaly } from '@nexus/factory-domain/documents/legal'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import { issueStops } from '@nexus/factory-domain/invoicing/checks'
import { INVOICES_ISSUE, INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { PRESS_UNDO_SECONDS } from '@nexus/factory-domain/invoicing/presses/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { passChecks } from '../../../platform/overrides/overrides'
import { draftFromDdtsInCommand, draftPlanOf, scopeOfDdts, type DraftPlan, type DraftScope } from '../from-shipment/draft'
import { readDdts } from '../from-shipment/store'
import { draftFromShipmentInCommand } from '../from-shipment/without-ddt'
import { draftChecks, refusal } from '../issue'
import { assertMay, officeContextOf, officeInvoice, readInvoice, type InvoiceRow, type Reader } from '../store'
import { insertPress, pressViews, problemRows, readPress, type PressProblem, type PressView } from './store'

/**
 * "Invoice and send" (invoices.issue, a fresh code): one press makes the invoice of goods that left (or takes a draft), checks all the issue
 * will check, and keeps the press on the server. Nothing is final yet: the number is taken by the worker when the seconds are over (./go.ts),
 * also when the person closed the page; until then one press takes it back (./undo.ts), and a draft made for it goes with it. Several rows
 * are several commands: a row that cannot go says why, the others go.
 */

export interface GoodsInput {
  readonly ddtIds?: readonly string[] | undefined
  readonly shipmentId?: string | undefined
  readonly salesOrderId?: string | undefined
  readonly invoiceId?: string | undefined
  readonly version?: number | undefined
}

export interface AskInput {
  readonly items: readonly (GoodsInput & { readonly contactId?: string | undefined })[]
  readonly mail: boolean
  readonly message?: string | undefined
  readonly taxOffice: boolean
  readonly override?: OverrideInput | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** What is asked, named exactly once. */
function kindOfGoods(goods: GoodsInput, path: string): 'ddts' | 'shipment' | 'draft' {
  const named = [goods.ddtIds !== undefined, goods.shipmentId !== undefined, goods.invoiceId !== undefined].filter(Boolean).length
  if (named !== 1) throw new ValidationError('Name what is invoiced: delivery notes, a shipment, or a draft.', [{ path, message: 'One of ddtIds, shipmentId or invoiceId.' }])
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
    if (draft.status !== 'DRAFT') throw new InvalidStateError(`It has its number already: ${draft.number}.`)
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
    if (current.status !== 'DRAFT') throw new InvalidStateError(`It has its number already: ${current.number}.`)
    return current
  }
  const made = goods.ddtIds
    ? await draftFromDdtsInCommand(tools, known.scope, [...new Set(goods.ddtIds)], { ddtIds: goods.ddtIds }, known.plan!, 'invoices.fromDdts')
    : await draftFromShipmentInCommand(tools, { shipmentId: goods.shipmentId!, salesOrderId: goods.salesOrderId }, known.scope, known.plan!)
  return (await readInvoice(tools.tx, made.invoice.id))!
}

/** The company's way to the tax office: null outside Italy (no file is made), else none, linked for practice, or linked. */
export async function taxOfficeOf(db: Reader, companyId: string): Promise<'none' | 'practice' | 'linked' | null> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { country: true, address: true } })
  if (!company || !inItaly({ country: company.country, address: company.address as unknown as PostalAddress | null })) return null
  const accounts = await db.integrationAccount.findMany({ where: { provider: 'SDI', companyId, status: { not: 'DISABLED' } }, select: { mode: true, status: true } })
  const only = accounts.length === 1 && accounts[0]!.status === 'ACTIVE' ? accounts[0]! : null
  return only === null ? 'none' : only.mode === 'LIVE' ? 'linked' : 'practice'
}

async function askOne(caller: CommandCaller, item: AskInput['items'][number], body: AskInput, index: number, idempotencyKey: string | undefined): Promise<string> {
  const path = `body/items/${index}`
  const known = await goodsPlan(caller, item, path, INVOICES_ISSUE)
  const draft = known.draft
  if (draft && item.version === undefined) throw new ValidationError('Say which version of the draft you saw.', [{ path: `${path}/version`, message: 'The draft\'s version.' }])
  const { result } = await command(
    caller,
    { name: 'invoices.askSend', idempotencyKey, input: { ...body, items: [item] }, ...(draft ? { record: { type: 'Invoice' as const, id: draft.id, expectedVersion: item.version } } : {}) },
    async (tools) => {
      const invoice = await draftOfGoods(tools, item, known)
      // All the issue will ask, now: a press that could only be refused is not kept, and a draft made for it is not either.
      const checks = await draftChecks(tools.tx, invoice)
      const split = issueStops(checks.problems)
      if (split.stops.length > 0) throw refusal(checks.problems)
      await passChecks(tools, split.warnings, body.override)
      if (checks.periodLock?.level === 'SOFT' && !body.periodLockOverride) throw new DomainError('conflict', checks.periodLock.words, [{ path: 'period/SOFT_LOCKED', message: checks.periodLock.words }])
      if (body.taxOffice) {
        const way = await taxOfficeOf(tools.tx, invoice.companyId)
        if (way === null || way === 'none') throw new ValidationError('This company has no connection to the tax office.', [{ path: 'body/taxOffice', message: 'Leave it out: the e-invoice file goes another way.' }])
      }
      const asked = { mail: body.mail, taxOffice: body.taxOffice, ...(item.contactId ? { contactId: item.contactId } : {}), ...(body.message ? { message: body.message } : {}), ...(body.override ? { override: body.override } : {}), ...(body.periodLockOverride ? { periodLockOverride: body.periodLockOverride } : {}) }
      return { pressId: await insertPress(tools, { companyId: invoice.companyId, partyId: invoice.buyerPartyId, kind: 'INVOICE_SEND', recordId: invoice.id, recordVersion: invoice.version, madeRecord: draft === null, asked: asked as unknown as Prisma.InputJsonObject }) }
    },
  )
  return result.pressId
}

/** The database's own word that somebody pressed on the same record in the same moment. */
const pressedTwice = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'P2002'
export const TWICE: PressProblem = Object.freeze({ code: 'PRESSED_ALREADY', path: 'press/PRESSED_ALREADY', message: 'Somebody pressed on it just now: it is on its way.' })

/** Runs each row's own command; a refusal is that row's answer. One row alone that is refused is still an answer, never an error page. */
export async function askEach(rows: readonly unknown[], one: (index: number) => Promise<string>): Promise<{ index: number; pressId: string | null; problems: PressProblem[] }[]> {
  const results = []
  for (const index of rows.keys()) {
    try {
      results.push({ index, pressId: await one(index), problems: [] })
    } catch (error) {
      if (pressedTwice(error)) results.push({ index, pressId: null, problems: [TWICE] })
      else if (!isDomainError(error)) throw error
      else results.push({ index, pressId: null, problems: problemRows(error.issues ?? [], error.message, error.code.toUpperCase()) })
    }
  }
  return results
}

/** The asked presses as the page reads them. */
export async function answerOf(caller: CommandCaller, results: readonly { index: number; pressId: string | null; problems: PressProblem[] }[]): Promise<{ results: { index: number; press: PressView | null; problems: PressProblem[] }[]; waitSeconds: number }> {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const answers = []
    for (const row of results) {
      const press = row.pressId ? await readPress(db, row.pressId) : null
      answers.push({ index: row.index, press: press ? (await pressViews(db, context, [press], serverClock.now()))[0]! : null, problems: row.problems })
    }
    return { results: answers, waitSeconds: PRESS_UNDO_SECONDS }
  })
}

/** POST /invoicing/presses/invoices. */
export async function askInvoices(caller: CommandCaller, body: AskInput, idempotencyKey: string | undefined, stepUp: () => void) {
  officeContextOf(caller)
  stepUp()
  return answerOf(caller, await askEach(body.items, (index) => askOne(caller, body.items[index]!, body, index, idempotencyKey ? `${idempotencyKey}:${index}` : undefined)))
}
