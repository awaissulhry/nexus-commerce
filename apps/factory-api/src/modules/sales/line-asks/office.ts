import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import type { LinePick } from '@nexus/factory-domain/sales/configurator/rules'
import { ASK_MISSING_WORDS, askConfirmLine, askLineWords, askMissing, askMoveProblem, MADE_TO_MEASURE_WORDS, refuseAskProblems, type AskConfirmLine, type AskConfirmTyped, type AskMissing } from '@nexus/factory-domain/sales/line-asks/rules'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import type { AddressRead } from '@nexus/factory-domain/parties/address-approval'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { COLOUR_NAME_MAX, kindOfGarment, sizeInWordsWarning, sizeOnLine, type SizeOnLine } from '@nexus/factory-domain/sales/other-products/rules'
import { sizeNotNamedCheck } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { ownValueFields, type OwnColumnKind } from '@nexus/factory-domain/sales/own-columns/rules'
import { withChoicesWords } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { isMaterialTopic } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { isGoodsLine, MAX_TEXT, priceText } from '@nexus/factory-domain/sales/quotes/quotes'
import { LINE_ASK_CONFIRMED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { COMMAND_SETTINGS, runCommand, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import type { Clock } from '../../../core/time'
import { moveFilesInCommand } from '../../../platform/files/move-record'
import { writeQuietLine } from '../../../platform/threads/quiet-lines'
import { withAutoApply } from '../../production/work-order-changes/auto'
import { lockOrderLines } from '../../production/work-orders/store'
import { nameInstead, officeSees } from '../../brand-privacy/facts' // N22 (session 6)
import { lineAskFor } from '../../brand-privacy/mask' // N22
import { officeContextOf } from '../orders/access'
import { amendInCommand } from '../orders/amend'
import { askRevisedInCommand, deliverRevisedAsk, prepareRevisedAsk, type AskMailer, type RevisedAsked } from '../orders/ask-revised'
import { companyLanguageOf } from '../../product/style-texts/texts'
import { agreedOnBasis } from '../../pricing/on-basis'
import { quotePartyOf } from '../quotes/store'
import { officeOrder } from '../orders/moves'
import { readLines, readOrder, type OrderRow } from '../orders/store'
import { writeOwnValueInCommand } from '../own-columns/commands'
import { COLUMN_SELECT } from '../own-columns/store'
import { addressUnreadError, approveReadAddresses, waitingAddresses } from '../portal-ordering/address-check'
import { choiceLeatherOf } from '../portal-ordering/choice-leather'
import { assertBrandWall, didYouMean, makeOtherProductsInCommand, mayMakeProducts, NO_PRODUCTS, offeredProductsOf, type MadeFor, type NewProductInput } from '../other-products/make'
import { completeDesignsInCommand, withDesignChecks } from '../other-products/own-design'
import { sizeFactsOf } from '../other-products/sizes'
import { askFilesOf } from './files'
import { refuseInCommand } from './refuse'
import { ASK_FILE_RECORD, askView, cellsOfAsk, choicesOfAsk, fileRecordsOf, ownValuesOf, readAskNames, readAsks, type AskRow, type Reader } from './store'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan 2026-12-17: O1, N10, D9) — the office's side of the new lines a customer asks for after
 * Confirm.
 *
 *   read      GET  /sales/orders/:orderId/line-asks                 orders.view over the order (the factory's designer of the order too):
 *                                                                    every ask with its state; a sheet's name only with
 *                                                                    sales.measurements.view
 *   confirm   POST /sales/orders/:orderId/line-asks/confirm          orders.manage: one or many asks in ONE command — each becomes ONE line
 *                                                                    of the order through the order's own amendment (orders/amend.ts: its
 *                                                                    price, VAT, work orders), with the customer's note, its words of
 *                                                                    the material and the size, its own values and its own delivery
 *                                                                    address; its files MOVE to the line; the history and the quiet chat
 *                                                                    line are written. What the office types over an ask (product,
 *                                                                    colour, size, pieces, price…) goes onto the line; the ask keeps
 *                                                                    what was asked. The total goes up: the customer is asked to accept
 *                                                                    the new version, once, in the same command
 *   refuse    POST /sales/orders/:orderId/line-asks/:askId/refuse    orders.manage: REFUSED with the words the customer reads
 *
 * Nothing here stops a confirm but a gap the line cannot be made without (its product, colour, size, pieces: named row by row). A draft
 * design of the customer's own that has no colour or no size yet is no such gap: the Confirm completes it, asked first as a warning with the
 * order's own (other-products/own-design.ts). A size in
 * words is made as one size of the product, the words kept and said (other-products sizeOnLine); words that name no size ("as the sample") are
 * asked first, as a warning with the others (other-products/size-not-named). Two confirms at once make one line: each
 * ask's row is locked and must still be ASKED at the version read.
 */

// ---- read ----------------------------------------------------------------------------------------------------------------------

export async function officeAsks(caller: CommandCaller, orderId: string, now: Date) {
  return listOf(caller, await officeOrder(caller, orderId, ORDERS_VIEW), now)
}

async function listOf(caller: CommandCaller, order: OrderRow, now: Date) {
  const actor = actorOf(officeContextOf(caller))
  const seesSheets = can(actor, SALES_MEASUREMENTS_VIEW, { companyId: order.companyId, partyId: order.partyId })
  return caller.withClient(async (client) => {
    const asks = await readAsks(client, order.id)
    const here = <R>(work: (db: typeof client) => Promise<R>): Promise<R> => work(client)
    const files = await askFilesOf({ door: 'office', preview: false, actor, seesPrices: seesPrices(actor), scoped: here, inTenant: here }, order, asks)
    const names = await readAskNames(client, asks)
    const people = await askersOf(client, asks)
    const instead = await nameInstead(client, actor, order, order.id) // the designer's wall
    const sizes = await sizeFactsOf(client, asks.flatMap((ask) => (ask.styleId !== null ? [ask.styleId] : [])))
    const all = new Map(asks.map((ask) => [ask.id, ask]))
    const inWords = (ask: AskRow): boolean => ask.status === 'ASKED' && ask.styleId === null
    const products = asks.some(inWords) ? await offeredProductsOf(client, order) : NO_PRODUCTS
    const sees = await officeSees(client, officeContextOf(caller), order, { salesOrderId: order.id }) // N22 (session 6)
    const addresses = sees.address ? await waitingAddresses(client, order.partyId, asks.filter((ask) => ask.status === 'ASKED').map((ask) => ask.shipToAddressId)) : []
    return {
      asOf: toUtcIso(now),
      orderId: order.id,
      orderVersion: (await client.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { version: true } })).version,
      mayAnswer: can(actor, ORDERS_MANAGE, { companyId: order.companyId, partyId: order.partyId }),
      mayMakeProducts: mayMakeProducts(caller, order.companyId),
      waiting: asks.filter((ask) => ask.status === 'ASKED').length,
      asks: asks.map((ask) => {
        const line = askConfirmLine(cellsOfAsk(ask))
        const facts = line.styleId === null ? undefined : sizes.get(line.styleId)
        const made = ask.status === 'ASKED' && facts ? sizeOnLine(line.size, facts) : null
        return {
          ...lineAskFor(askView(ask, { all, names, ...files, seesSheets }), sees),
          ...(sees.people === false ? { note: null } : {}), // the designer's wall: what the customer wrote with its ask is for the office
          askedBy: ask.createdById === null ? null : (instead ?? people.get(ask.createdById) ?? null),
          /** The size its line is made in when its own is none of the product's (the words stay on the line); null: as asked. */
          madeAs: made && made.words !== null ? { size: made.size, words: made.words } : null,
          /** The delivery address the customer added for it: a yes to the line is the yes to it. */
          newAddress: ask.status === 'ASKED' ? (addresses.find((address) => address.id === ask.shipToAddressId) ?? null) : null,
          productKind: inWords(ask) ? kindOfGarment(ask.garmentType) : null,
          close: inWords(ask) ? didYouMean(ask.description ?? ask.garmentType, products) : [],
        }
      }),
    }
  })
}

async function askersOf(db: Reader, asks: readonly AskRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(asks.flatMap((ask) => (ask.createdById !== null ? [ask.createdById] : [])))]
  if (ids.length === 0) return new Map()
  return new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
}

// ---- confirm ---------------------------------------------------------------------------------------------------------------------

export interface ConfirmAskInput extends AskConfirmTyped {
  readonly askId: string
  /** The ask's version as read: an ask the customer changed meanwhile is read again first. */
  readonly version: number
  /** D3, D7: a new product of this customer (one of the body's), a colour in words: made first, in the same command. */
  readonly newProductKey?: string | undefined
  readonly newColour?: { readonly name: string } | undefined
  /** The line's words and the office's note for the floor (absent: made from the ask). */
  readonly description?: string | null | undefined
  readonly note?: string | null | undefined
  /** The line's options (absent: the material asked, when it is an option of the product). */
  readonly options?: readonly LinePick[] | undefined
  /** The factory price (price grain); absent: the customer's agreed price, else the list's. */
  readonly unitPrice?: string | null | undefined
}
export interface ConfirmAsksBody {
  /** The order's version as read (absent: as it is now). */
  readonly version?: number | undefined
  readonly asks: readonly ConfirmAskInput[]
  readonly newProducts?: readonly NewProductInput[] | undefined
  readonly reason?: string | undefined
  readonly extraOutcome?: ExtraOutcome | null | undefined
  readonly override?: OverrideInput | undefined
  /** The new delivery addresses the window showed, each at the version it showed: this yes is the yes to them, and to no other. */
  readonly addressesRead?: readonly AddressRead[] | undefined
}

interface PlannedAsk {
  readonly ask: AskRow
  readonly typed: ConfirmAskInput
  readonly line: AskConfirmLine & { readonly styleId: string; readonly colourwayId: string; readonly pieces: number }
  readonly size: SizeOnLine
  readonly leather: string | null
  readonly materialText: string | null
}

const FIELD_OF: Readonly<Record<AskMissing, string>> = Object.freeze({ PRODUCT: 'styleId', COLOUR: 'colourwayId', SIZE: 'size', PIECES: 'pieces' })
const nameOf = (ask: AskRow, place: number): string => askLineWords(cellsOfAsk(ask))?.split(' · ')[0]?.slice(0, 60) ?? `New line ${place + 1}`

/** The asks named, locked in one order, each still waiting at the version read (409 in words), in the body's order. */
async function lockedAsks(tools: CommandTools, orderId: string, named: readonly ConfirmAskInput[]): Promise<{ readonly rows: AskRow[]; readonly all: Map<string, AskRow> }> {
  const ids = [...new Set(named.map((entry) => entry.askId))].sort()
  if (ids.length !== named.length) throw new ValidationError('An ask is named twice.', [{ path: 'body/asks', ...inWords('An ask is named twice.', 'La stessa richiesta c’è due volte.') }])
  await tools.tx.$queryRaw`SELECT a.id FROM "OrderLineAsk" a WHERE a.id = ANY(${ids}::uuid[]) ORDER BY a.id FOR UPDATE`
  const all = new Map((await readAsks(tools.tx, orderId)).map((row) => [row.id, row]))
  const rows = named.map((entry, index) => {
    const row = all.get(entry.askId)
    if (!row) throw new NotFoundError('Line not found.', 'La riga non si trova.')
    const words = askMoveProblem(row.status, 'CONFIRM')
    if (words) throw new DomainError('invalid_state', words.en, [{ path: `body/asks/${index}/${row.status}`, ...inWords(words.en, words.it) }], words)
    if (row.version !== entry.version) throw new StaleVersionError('OrderLineAsk', row.id, row.version, entry.version)
    return row
  })
  return { rows, all }
}

/** Each ask as the line it becomes, or every gap named by its row (400 in words; nothing written). */
async function plannedAsks(db: Reader, rows: readonly AskRow[], body: ConfirmAsksBody): Promise<PlannedAsk[]> {
  const lines = rows.map((ask, index) => askConfirmLine(cellsOfAsk(ask), body.asks[index]!))
  const sizes = await sizeFactsOf(db, lines.flatMap((line) => (line.styleId !== null ? [line.styleId] : [])))
  const issues: Issue[] = []
  const planned: PlannedAsk[] = []
  for (const [index, line] of lines.entries()) {
    const ask = rows[index]!
    const typed = body.asks[index]!
    const gaps = askMissing(line)
    for (const gap of gaps) issues.push({ path: `body/asks/${index}/${FIELD_OF[gap]}`, message: `${nameOf(ask, index)}: ${ASK_MISSING_WORDS[gap].en}` })
    if (gaps.length > 0) continue
    const facts = sizes.get(line.styleId!)
    // FR-2 (fix round 2026-12-21, R2 #14; rule R3): a made-to-measure ask of a product with no size at all (no range, no scale) is made in
    // the person's base size as said (else the product's base size): no size of the product is asked; with none said, the office types it.
    const size = facts ? (sizeOnLine(line.size, facts) ?? (line.madeToMeasure ? madeToMeasureSize(line.size, facts.baseSize) : null)) : null
    if (!size) {
      const mtm = facts !== undefined && line.madeToMeasure
      issues.push(
        mtm
          ? { path: `body/asks/${index}/size`, message: `${nameOf(ask, index)}: ${ASK_MISSING_WORDS.SIZE.en}` }
          : { path: `body/asks/${index}/styleId`, ...inWords(facts ? `${nameOf(ask, index)}: ${facts.code} has no size yet: add one on its page.` : `${nameOf(ask, index)}: not a product this company sells.`, facts ? `${nameOf(ask, index)}: ${facts.code} non ha ancora una taglia. Aggiungila nella sua pagina.` : `${nameOf(ask, index)}: questa società non vende questo prodotto.`) },
      )
      continue
    }
    // The material asked: the product's own option of that name, else the customer's words on the line. Another product than asked, or
    // options the office typed: theirs.
    const picked = (choicesOfAsk(ask.choices) ?? []).find((choice) => isMaterialTopic(choice.topic) && choice.picked !== null)?.picked ?? null
    const leather = typed.options === undefined && picked !== null ? await choiceLeatherOf(db, { styleId: line.styleId, choices: ask.choices }) : null
    planned.push({ ask, typed, line: { ...line, styleId: line.styleId!, colourwayId: line.colourwayId!, pieces: line.pieces! }, size, leather, materialText: leather === null ? (picked?.slice(0, 200) ?? null) : null })
  }
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  return planned
}

/** FR-2 (R2 #14): the size a made-to-measure line is made in when its product has none at all — the size said, else its base size; null: none. */
const madeToMeasureSize = (said: string | null, baseSize: string | null): SizeOnLine | null => {
  const size = said?.trim() || baseSize?.trim() || null
  return size === null ? null : { size, words: null }
}

/** The line's note for the floor: where it comes from and what its cells cannot say (never the customer's note: that is customerNote). */
function floorNoteOf(plan: PlannedAsk, language: 'it' | 'en'): string | null {
  if (plan.typed.note !== undefined) return plan.typed.note
  const it = language === 'it'
  const parts = [
    it ? 'Riga nuova chiesta dal cliente' : 'New line the customer asked for',
    ...(plan.ask.colourText ? [`${it ? 'Colore' : 'Colour'}: ${plan.ask.colourText}`] : []),
    ...(plan.size.words !== null ? [`${it ? 'Taglia chiesta' : 'Size asked'}: ${plan.size.words}`] : []),
    ...(plan.line.madeToMeasure ? [it ? 'Su misura' : 'Made to measure'] : []),
  ]
  return withChoicesWords(parts.join(' · '), choicesOfAsk(plan.ask.choices), MAX_TEXT.note, language)
}

/** Every ask with its product and colour: what the body makes new is made first (other-products/make.ts), then read as typed. */
async function madeAsksIn(tools: CommandTools, order: OrderRow, rows: readonly AskRow[], sent: ConfirmAsksBody): Promise<{ readonly body: ConfirmAsksBody; readonly warnings: readonly Words[]; readonly checks: readonly CheckResult[] }> {
  const wanted = sent.asks.map((typed, index) => {
    const line = askConfirmLine(cellsOfAsk(rows[index]!), typed)
    return { at: `body/asks/${index}`, ...(typed.newProductKey !== undefined ? { newProductKey: typed.newProductKey } : { styleId: line.styleId ?? undefined }), ...(typed.newColour !== undefined || typed.newProductKey !== undefined ? { newColour: typed.newColour ?? colourAsked(rows[index]!) } : { colourwayId: line.colourwayId ?? undefined }), sizes: line.size === null ? [] : [line.size] }
  })
  const customer: MadeFor = { companyId: order.companyId, partyId: order.partyId, from: { recordType: 'SalesOrder', recordId: order.id } }
  const made = await makeOtherProductsInCommand(tools, customer, sent.newProducts ?? [], wanted)
  await assertBrandWall(tools.tx, order.partyId, made.targets.map((target, index) => ({ at: `body/asks/${index}`, ...target })))
  // The customer's own draft designs these asks name, still without a colour or any size (the lead's decision of 2026-12-17).
  const designs = await completeDesignsInCommand(
    tools,
    customer,
    made.targets.map((target, index) => {
      const ask = rows[index]!
      const { size, madeToMeasure } = askConfirmLine(cellsOfAsk(ask), sent.asks[index]!)
      return { ...target, colourText: ask.colourText, sizes: size !== null ? [size] : madeToMeasure ? [null] : [] }
    }),
    order.language === 'it' ? 'it' : 'en',
  )
  const asks = sent.asks.map((typed, index) => ({ ...typed, styleId: made.targets[index]!.styleId ?? undefined, colourwayId: made.targets[index]!.colourwayId ?? designs.colours.get(index) }))
  return { body: { ...sent, asks }, warnings: made.warnings, checks: designs.checks }
}
/** A new product's colour when the office types none: the customer's own words of it. */
const colourAsked = (ask: AskRow): { name: string } | undefined => (ask.colourText?.trim() ? { name: ask.colourText.trim().slice(0, COLOUR_NAME_MAX) } : undefined)

/**
 * The office's Confirm of one or many asks (this file's head). The total goes up: the customer is asked to accept the new version by
 * itself, ONE ask for the whole Confirm, in the same command (orders/ask-revised.ts; an older ask still open is taken back there). No
 * `customerSaidYes` (change-requests, D3): who asked for a new line saw no price of it, so its ask is never the yes. "Record the yes by
 * hand" stays the office's way on. `mailer`: how the ask's link is mailed (the route's; none: the portal asks all the same).
 */
export async function confirmAsks(caller: CommandCaller, orderId: string, sent: ConfirmAsksBody, idempotencyKey: string | undefined, clock: Clock, mailer: AskMailer | null = null) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const ask = await prepareRevisedAsk(caller, context, order, mailer)
  let asked: RevisedAsked | null = null
  const { result } = await withAutoApply((autoApply) =>
    runCommand(
      caller,
      { name: 'orders.confirmLineAsks', idempotencyKey, input: { orderId, ...sent } },
      async (tools) => {
        const { tx, now } = tools
        // The lines' locks first, as the order's cancel and its amendment take them: a cancel holds the order and then refuses its asks
        // (./refuse.ts), so a Confirm that held the asks and then waited for the order would be its deadlock.
        await lockOrderLines(tx, context.tenantId, (await tx.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true } })).map((line) => line.id))
        const { rows, all } = await lockedAsks(tools, order.id, sent.asks)
        const { body, warnings: madeWarnings, checks } = await madeAsksIn(tools, order, rows, sent)
        const plans = await plannedAsks(tx, rows, body)
        const sizes = sizeNotNamedCheck(plans.flatMap(({ ask, size }, index) => (size.guessed === undefined ? [] : [{ line: nameOf(ask, index), words: size.words!, size: size.size, guessed: size.guessed }])))
        const fresh = (await readOrder(tx, order.id))!
        const kept = (await readLines(tx, order.id)).filter(isGoodsLine).map((line) => ({ id: line.id }))
        const house = (await companyLanguageOf(tx, order)) === 'it' ? 'it' : 'en'
        // A price is typed without VAT, as in every window of a new line: the order of a private customer takes it with theirs.
        const buyer = plans.some((plan) => plan.typed.unitPrice) ? await quotePartyOf(tx, order.partyId, now, order.companyId) : null
        const onBasis = (price: string): string => (buyer ? agreedOnBasis(price, fresh.taxMode, buyer) : price)
        // The order's own amendment writes the lines: their price, VAT, options, work orders. The customer's yes to the new total is never the
        // office's tick here: a total that goes up asks for it, one that does not asks nothing (its rule when no tick is given).
        const amend = () => amendInCommand(
          tools,
          context.tenantId,
          fresh,
          {
            version: body.version ?? fresh.version,
            reason: body.reason,
            extraOutcome: body.extraOutcome,
            override: body.override,
            lines: [
              ...kept,
              ...plans.map((plan) => ({
                styleId: plan.line.styleId,
                colourwayId: plan.line.colourwayId,
                sizes: [{ size: plan.size.size, quantity: plan.line.pieces }],
                // FR-2 (R2 #14): a made-to-measure ask asks no size and no SKU of its product; the line keeps its base-size row.
                ...(plan.line.madeToMeasure ? { madeToMeasure: true } : {}),
                ...(plan.typed.unitPrice !== undefined && plan.typed.unitPrice !== null ? { unitPrice: priceText(onBasis(plan.typed.unitPrice)) } : {}),
                description: plan.typed.description !== undefined ? plan.typed.description : askLineWords(cellsOfAsk(plan.ask)),
                note: floorNoteOf(plan, house),
                options: plan.typed.options ?? (plan.leather !== null ? [{ valueId: plan.leather }] : undefined),
              })),
            ],
          },
          { autoApply, restyle: true },
        )
        const done = await withDesignChecks(tools, sizes ? [...checks, sizes] : checks, body.override, amend) // one 409 for one press
        const made = await tx.salesOrderLine.findMany({ where: { orderId: order.id, id: { in: done.lineChanges.filter((line) => line.change === 'ADDED').map((line) => line.lineId) } }, select: { id: true, seq: true, sizeText: true, sizes: { select: { size: true } } }, orderBy: { seq: 'asc' } })
        if (made.length !== plans.length) throw new Error(`The amendment made ${made.length} lines of ${plans.length} asks.`)
        for (const line of done.lineChanges) await writeQuietLine(tools, { record: { type: 'SalesOrder', id: order.id }, actorId: context.actorId, eventKey: line.change === 'ADDED' ? 'quiet.lineAdded' : line.change === 'REMOVED' ? 'quiet.lineTakenOut' : 'quiet.lineChanged', eventArgs: { lineId: line.lineId } })
        const warnings: Words[] = [...madeWarnings]
        const lines: { askId: string; lineId: string }[] = []
        // A delivery address the customer added in the portal waits for our check: confirming the line that goes there approves it, as it was read. One nobody
        // read refuses all of it. Here, after the order: a party's lock is always taken after its order's.
        const { unread } = await approveReadAddresses(tools, { partyId: order.partyId, addressIds: rows.map((row) => row.shipToAddressId), read: sent.addressesRead, because: { type: 'SalesOrder', id: order.id, number: order.number } })
        if (unread.length > 0) throw addressUnreadError(unread)
        for (const [index, plan] of plans.entries()) {
          const line = made[index]!
          if (plan.size.words !== null && plan.size.guessed === undefined) warnings.push(sizeInWordsWarning(nameOf(plan.ask, index), plan.size.words, line.sizes[0]?.size ?? plan.size.size))
          await finishLine(tools, { order: fresh, plan, all, lineId: line.id, made: { size: line.sizes[0]?.size ?? plan.size.size, words: line.sizeText }, actorId: context.actorId, amendmentId: done.amendmentId })
          lines.push({ askId: plan.ask.id, lineId: line.id })
        }
        tools.emit({ type: 'order_line_ask.answered', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds: lines.map((line) => line.askId), answer: 'CONFIRMED', lineIds: lines.map((line) => line.lineId), amendmentId: done.amendmentId } })
        asked = await askRevisedInCommand(tools, context, order.id, ask)
        return { amendmentId: done.amendmentId, lines, warnings: warnings.map((words) => ({ it: words.it, en: words.en })), workOrders: done.workOrders, askedCustomer: asked !== null, at: toUtcIso(now) }
      },
      { ...COMMAND_SETTINGS, clock },
    ),
  )
  await deliverRevisedAsk(context, ask, asked, mailer, clock) // a repeat answers from its receipt and asked nothing: no second mail
  return { ...(await listOf(caller, order, clock.now())), confirmed: { amendmentId: result.amendmentId, lines: result.lines, warnings: result.warnings, workOrders: result.workOrders, askedCustomer: result.askedCustomer } }
}

/** What the amendment does not write on the line: the customer's words, address, own values; then its files, its ask and its history. */
async function finishLine(tools: CommandTools, input: { readonly order: OrderRow; readonly plan: PlannedAsk; readonly all: ReadonlyMap<string, AskRow>; readonly lineId: string; /** The size the amendment made it in (a custom size: the nearest one), and the words it kept. */ readonly made: { readonly size: string; readonly words: string | null }; readonly actorId: string; readonly amendmentId: string }): Promise<void> {
  const { tx, now } = tools
  const { order, plan, lineId } = input
  const { ask } = plan
  const sizeText = plan.size.words ?? input.made.words ?? (plan.line.madeToMeasure && plan.line.size === null ? MADE_TO_MEASURE_WORDS[order.language === 'it' ? 'it' : 'en'] : null)
  const words = { customerNote: ask.note, materialText: plan.materialText, sizeText: sizeText?.slice(0, 100) ?? null }
  if (ask.shipTo !== null || Object.values(words).some((value) => value !== null)) {
    await tx.salesOrderLine.update({ where: { id: lineId }, data: { ...words, ...(ask.shipTo !== null ? { shipTo: ask.shipTo as Prisma.InputJsonValue, shipToAddressId: ask.shipToAddressId } : {}) }, select: { id: true } })
  }
  const own = Object.entries(ownValuesOf(ask.ownValues))
  if (own.length > 0) {
    const columns = new Map((await tx.partyLineColumn.findMany({ where: { id: { in: own.map(([columnId]) => columnId) }, partyId: order.partyId }, select: COLUMN_SELECT })).map((column) => [column.id, column]))
    for (const [columnId, value] of own) {
      const column = columns.get(columnId)
      const parsed = column ? ownValueFields(column.kind as OwnColumnKind, column.choices, value) : null
      // A value its column no longer takes (a choice taken away since) stays on the ask.
      if (column && parsed?.ok) await writeOwnValueInCommand(tools, { partyId: order.partyId, userId: input.actorId, record: { orderId: order.id, companyId: order.companyId }, lineId, column, fields: parsed.fields })
    }
  }
  const files = await moveFilesInCommand(tools, [{ from: { recordType: ASK_FILE_RECORD, recordIds: fileRecordsOf(ask, input.all) }, to: { recordType: 'SalesOrderLine', recordId: lineId } }])
  await tx.orderLineAsk.update({ where: { id: ask.id }, data: { status: 'CONFIRMED', answeredAt: now, answeredById: input.actorId, salesOrderLineId: lineId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({
    action: LINE_ASK_CONFIRMED_ACTION,
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { askId: ask.id, status: ask.status, ...cellsOfAsk(ask) },
    after: { askId: ask.id, status: 'CONFIRMED', lineId, amendmentId: input.amendmentId, description: askLineWords(cellsOfAsk(ask)), styleId: plan.line.styleId, colourwayId: plan.line.colourwayId, size: input.made.size, sizeText, quantity: plan.line.pieces, files: files.map((file) => ({ fileId: file.fileId, category: file.category })) },
  })
}

// ---- refuse ------------------------------------------------------------------------------------------------------------------------

export async function refuseAsk(caller: CommandCaller, orderId: string, askId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey: string | undefined, clock: Clock) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const problems = refuseAskProblems(body.reason)
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  await runCommand(caller, { name: 'orders.refuseLineAsk', idempotencyKey, input: { orderId, askId, ...body } }, async (tools) => {
    const { rows } = await lockedAsks(tools, order.id, [{ askId, version: body.version }])
    await refuseInCommand(tools, order, rows, body.reason.trim(), context.actorId)
    return null
  }, { ...COMMAND_SETTINGS, clock })
  return listOf(caller, order, clock.now())
}
