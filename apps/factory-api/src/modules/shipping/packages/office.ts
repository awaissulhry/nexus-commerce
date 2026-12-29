import type { Prisma } from '@nexus/factory-db'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { RefusalCode } from '@nexus/factory-domain/shipping-packages/rules'
import { SHIPPING_MANAGE, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { isFactoryDesigner } from '@nexus/factory-domain/threads/designer/contact'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ifNothingChanged } from '../../../core/nothing-changed'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { assertTellsCustomer } from '../../../platform/threads/designer-wall'
import { readsCustomerWords } from '../../../platform/threads/records'
import { asTenantSystem } from '../../production/bundles/codes'
import { piecePicturesOf, pictureViews } from '../../production/baskets/pictures'
import { linePicturesFor } from '../../sales/portal-orders/line-pictures'
import { assertMay, mayOn, mayPlanShipments, officeContextOf } from '../access'
import { tenantOf } from '../cells'
import { answerPackage, answerStop, makePackage, openAgain, refusePackage, refuseProposal, takeBackAnswer, undoLast, type AnswerBody } from './acts'
import { planAsk, type AskBody } from './ask'
import { customerPieces, pieceNames, warehouseBoxes, boxShareOf, wholeIsFree } from './pieces'
import { ruleOf } from './rule'
import { boxesOfPackages, lockCustomer, readPackage, readPackages, stageOfPackage, type Actor, type PackageRow } from './store'
import type { OfficePackageView } from './contract'
import { factsOf, officeFacts, officePieceView, officeShareView, officeView, othersView, withoutCustomerWords, type Names } from './views'

/**
 * The office's side of packages. Reading: shipping.view over the package's company and customer, so a person limited to some customers
 * gets another customer's package as an unknown one. Answering: who plans shipments (shipping.plan or shipping.manage), never a factory
 * designer: an answer goes to the customer, and only the office writes to one (a contact "may write" is for the chat of an order). Every list
 * of pieces starts from the package's customer: there is no way to ask here for anybody else's.
 */

const asOffice = (caller: CommandCaller): Actor => ({ side: 'OFFICE', userId: officeContextOf(caller).actorId, workerId: null })

/** Who answers this customer (see the head): the buttons ask it here, the acts refuse in words (assertTellsCustomer). */
const mayAnswer = (context: ReturnType<typeof officeContextOf>, place: { readonly companyId: string; readonly partyId: string }): boolean =>
  mayPlanShipments(context, place) && !isFactoryDesigner(actorOf(context), { companyId: place.companyId, partyId: place.partyId })

async function visible(caller: CommandCaller, packageId: string): Promise<PackageRow> {
  const context = officeContextOf(caller)
  const pack = await caller.withClient((client) => readPackage(client, packageId))
  assertMay(context, SHIPPING_VIEW, SHIPPING_VIEW, pack, 'Package')
  return pack as PackageRow
}

/** The package as this person reads it: a factory designer without what the customer and the office say to each other, as in the chat. */
const asRead = (context: ReturnType<typeof officeContextOf>, view: OfficePackageView): OfficePackageView =>
  readsCustomerWords(actorOf(context), 'Party', { companyId: view.companyId, siteId: null, partyId: view.party.id }) ? view : withoutCustomerWords(view)

async function viewsOf(caller: CommandCaller, packs: readonly PackageRow[]) {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  const read = await caller.withClient(async (client) => {
    const facts = await factsOf(client, packs, now)
    return { facts, own: await officeFacts(client, facts, (pack) => mayAnswer(context, pack), (shipment) => mayOn(context, SHIPPING_MANAGE, shipment), context.actorId, now) }
  })
  const own = { ...read.own, names: await pictured(caller, read.own.names, (lineId) => read.own.partyOfLine.get(lineId) ?? null) }
  return packs.map((pack) => asRead(context, officeView(read.facts.get(pack.id)!, own)))
}

/**
 * The same names, each with its picture: its product's, as the customer sees it in the portal, read for its own customer; the design of its own line
 * (production/baskets/pictures.ts) where the product has none. The design keeps two lines of one product apart (`fileId`). After the other read is over.
 */
async function pictured(caller: CommandCaller, names: Names, partyOf: (lineId: string) => string | null): Promise<Names> {
  const byParty = new Map<string, { id: string; styleId: string; colourwayId: string }[]>()
  for (const [id, name] of names) {
    const partyId = partyOf(id)
    if (partyId) byParty.set(partyId, [...(byParty.get(partyId) ?? []), { id, styleId: name.styleId, colourwayId: name.colourwayId }])
  }
  const system = asTenantSystem(caller, officeContextOf(caller))
  const ids = [...byParty.values()].flatMap((lines) => lines.map((line) => line.id))
  // No file right is asked: every package here was found by the reader's own right to see it (company and customer).
  const designs = await pictureViews(system, await caller.withClient((client) => piecePicturesOf(client, ids)))
  const out = new Map(names)
  for (const [partyId, lines] of byParty) {
    for (const [id, picture] of await linePicturesFor((work) => caller.withClient(work), system, partyId, lines)) out.set(id, { ...names.get(id)!, picture })
  }
  for (const [id, design] of designs) out.set(id, { ...names.get(id)!, picture: { small: out.get(id)?.picture?.small ?? { url: design.src, expiresAt: design.expiresAt }, fileId: design.fileId } })
  return out
}
const oneView = async (caller: CommandCaller, packageId: string) => ({ package: (await viewsOf(caller, [await visible(caller, packageId)]))[0]! })

export type OfficeTab = 'toAnswer' | 'toPack' | 'onTheWay' | 'arrived' | 'ended' | 'all'
const LIMIT = 200

/**
 * GET /shipping/packages. `toAnswer`: what waits for the office (asked, a bench's proposal, a wish to stop) and what waits for the
 * customer; `toPack`: a yes was said, nothing left yet. Of one order: every package with a piece of it.
 */
export async function listPackages(caller: CommandCaller, query: { readonly companyId?: string | undefined; readonly partyId?: string | undefined; readonly salesOrderId?: string | undefined; readonly tab: OfficeTab }) {
  const context = officeContextOf(caller)
  const scope = scopeWhere(actorOf(context), SHIPPING_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.PackageWhereInput
  const orderLine = query.salesOrderId ? { OR: [{ salesOrderLine: { orderId: query.salesOrderId } }, { insteadLine: { orderId: query.salesOrderId } }] } : null
  const base: Prisma.PackageWhereInput = { AND: [scope, query.companyId ? { companyId: query.companyId } : {}, query.partyId ? { partyId: query.partyId } : {}, orderLine ? { lines: { some: { takenOutAt: null, ...orderLine } } } : {}] }
  const states: Prisma.PackageWhereInput =
    query.tab === 'toAnswer'
      ? { OR: [{ state: { in: ['ASKED', 'CHANGED'] } }, { proposalId: { not: null } }, { stopAskedAt: { not: null } }] }
      : query.tab === 'ended'
        ? { state: { in: ['REFUSED', 'TAKEN_BACK'] } }
        : query.tab === 'all'
          ? {}
          : { state: 'CONFIRMED' }
  const read = await caller.withClient(async (client) => {
    // What waits longest comes first; what is over, the newest first.
    const waits = query.tab === 'toAnswer' || query.tab === 'toPack'
    const rows = (await readPackages(client, { AND: [base, states] }, LIMIT, waits ? [{ askedAt: 'asc' }, { id: 'asc' }] : [{ askedAt: 'desc' }, { id: 'desc' }])).filter((pack) => mayOn(context, SHIPPING_VIEW, pack))
    const boxes = await boxesOfPackages(client, rows)
    const wanted = rows.filter((pack) => {
      const own = boxes.get(pack.id) ?? []
      const stage = stageOfPackage(pack, own)
      // Single pieces in our warehouse stand on no shipment's row of their own: the package stays here until they left too.
      if (query.tab === 'toPack') return stage === 'CONFIRMED' || stage === 'PACKING' || (stage === 'ON_THE_WAY' && own.some((box) => box.some && !box.sentOn))
      if (query.tab === 'onTheWay') return stage === 'ON_THE_WAY'
      if (query.tab === 'arrived') return stage === 'ARRIVED' || stage === 'CAME_BACK'
      return true
    })
    const count = (where: Prisma.PackageWhereInput) => client.package.count({ where: { AND: [base, where] } })
    return {
      wanted,
      counts: {
        toAnswer: await count({ OR: [{ state: 'ASKED' }, { proposalId: { not: null } }, { stopAskedAt: { not: null } }] }),
        waiting: await count({ state: 'CHANGED' }),
        // To pack: confirmed, and a shipment that has not left or none yet.
        toPack: await count({ state: 'CONFIRMED', OR: [{ shipments: { some: { status: { in: ['DRAFT', 'PACKED'] } } } }, { shipments: { none: { status: { not: 'CANCELLED' } } } }, { lines: { some: { takenOutAt: null, boxPieces: true, warehousePartId: null, answer: 'KEEP' } } }] }),
      },
    }
  })
  return { asOf: toUtcIso(serverClock.now()), packages: await viewsOf(caller, read.wanted), counts: read.counts }
}

/** GET /shipping/packages/:packageId: the package, and for each missing piece the customer's other free ones. */
export async function getPackage(caller: CommandCaller, packageId: string) {
  const context = officeContextOf(caller)
  const pack = await visible(caller, packageId)
  const now = serverClock.now()
  const { fact, facts } = await caller.withClient(async (client) => {
    const all = await factsOf(client, [pack], now)
    const of = all.get(pack.id)!
    const extra = of.outlooks.flatMap((outlook) => outlook.others.map((piece) => piece.salesOrderLineId))
    return { fact: of, facts: await officeFacts(client, all, (row) => mayAnswer(context, row), (shipment) => mayOn(context, SHIPPING_MANAGE, shipment), context.actorId, now, extra) }
  })
  const own = { ...facts, names: await pictured(caller, facts.names, () => pack.partyId) }
  return { package: asRead(context, officeView(fact, own)), others: othersView(fact, own), couriers: [...fact.rule.couriers] }
}

// ---- the acts --------------------------------------------------------------------------------------------------------------------------------

async function act(caller: CommandCaller, packageId: string, name: `packages.${string}`, body: { readonly version?: number | undefined }, idempotencyKey: string | undefined, work: (tools: CommandTools, by: Actor) => Promise<unknown>) {
  const context = officeContextOf(caller)
  const pack = await visible(caller, packageId)
  if (!mayPlanShipments(context, pack)) throw new ForbiddenError()
  assertTellsCustomer(context, 'Party', { companyId: pack.companyId, siteId: null, partyId: pack.partyId })
  await command(caller, { name, idempotencyKey, input: { packageId, ...body }, record: { type: 'Package', id: pack.id, ...(body.version === undefined ? {} : { expectedVersion: body.version }) } }, async (tools) => {
    await work(tools, asOffice(caller))
    return { packageId: pack.id }
  }).catch(ifNothingChanged(() => null))
  return oneView(caller, pack.id)
}

/** POST …/yes: what was asked, with the app's picks for a missing piece as long as none of them needs the customer. */
export const sayYes = (caller: CommandCaller, packageId: string, body: Pick<AnswerBody, 'lines' | 'leavesOn' | 'payer'> & { readonly version?: number | undefined }, idempotencyKey?: string) =>
  act(caller, packageId, 'packages.yes', body, idempotencyKey, (tools, by) => answerPackage(tools, packageId, body, 'YES', by))

/** POST …/change: another piece, courier, day, price or address; what needs the customer's yes waits for it. */
export const sendChange = (caller: CommandCaller, packageId: string, body: AnswerBody & { readonly version?: number | undefined }, idempotencyKey?: string) =>
  act(caller, packageId, 'packages.offer', body, idempotencyKey, (tools, by) => answerPackage(tools, packageId, body, 'CHANGE', by))

/** POST …/no */
export const sayNo = (caller: CommandCaller, packageId: string, body: { readonly version?: number | undefined; readonly code: RefusalCode; readonly words?: string | null | undefined; readonly pricesInWordsOk?: boolean | undefined }, idempotencyKey?: string) =>
  act(caller, packageId, 'packages.no', body, idempotencyKey, (tools, by) => refusePackage(tools, packageId, body, by))

/** POST …/take-back: a yes, or a change that waits for the customer. */
export const takeBack = (caller: CommandCaller, packageId: string, body: { readonly version?: number | undefined; readonly words?: string | null | undefined }, idempotencyKey?: string) =>
  act(caller, packageId, 'packages.takeAnswerBack', body, idempotencyKey, (tools, by) => takeBackAnswer(tools, packageId, body.words ?? null, by))

/** POST …/open-again: a no is the customer's ask again. */
export const reopen = (caller: CommandCaller, packageId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string) => act(caller, packageId, 'packages.openAgain', body, idempotencyKey, (tools, by) => openAgain(tools, packageId, by))

/** POST …/undo: the office's own last act, while nothing happened after it. */
export const undo = (caller: CommandCaller, packageId: string, body: { readonly stepId: string }, idempotencyKey?: string) => act(caller, packageId, 'packages.undoAnswer', { ...body } as { version?: number }, idempotencyKey, (tools, by) => undoLast(tools, packageId, body.stepId, by, 'en'))

/** POST …/keep: the packing bench's proposal is not taken: what was agreed stays. */
export const keepAgreed = (caller: CommandCaller, packageId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string) => act(caller, packageId, 'packages.keep', body, idempotencyKey, (tools, by) => refuseProposal(tools, packageId, by))

/** POST …/stop: the customer asked to stop it while it is packed. */
export const settleStop = (caller: CommandCaller, packageId: string, body: { readonly version?: number | undefined; readonly answer: 'STOP' | 'TOO_LATE' }, idempotencyKey?: string) =>
  act(caller, packageId, 'packages.answerStop', body, idempotencyKey, (tools, by) => answerStop(tools, packageId, body.answer, by))

// ---- a package for a customer who called ---------------------------------------------------------------------------------------------------------

async function customerOf(caller: CommandCaller, place: { readonly companyId: string; readonly partyId: string }): Promise<void> {
  const context = officeContextOf(caller)
  const party = await caller.withClient((client) => client.party.findUnique({ where: { id: place.partyId }, select: { companyId: true, roles: true } }))
  if (!party || (party.companyId !== null && party.companyId !== place.companyId) || !mayOn(context, SHIPPING_VIEW, place)) throw new NotFoundError('Customer not found.')
  if (!mayPlanShipments(context, place)) throw new ForbiddenError()
  assertTellsCustomer(context, 'Party', { companyId: place.companyId, siteId: null, partyId: place.partyId })
  if (!party.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) throw new ValidationError('Not a customer.', [{ path: 'body/partyId', ...inWords('Expected a customer.', 'Scegli un cliente.') }], 'Non è un cliente.')
}

/** GET /shipping/packages/pieces?companyId=&partyId=: what of ONE customer can go now or soon. */
export async function officePieces(caller: CommandCaller, query: { readonly companyId: string; readonly partyId: string }) {
  await customerOf(caller, query)
  const read = await caller.withClient(async (client) => {
    const pieces = await customerPieces(client, query)
    const boxes = await warehouseBoxes(client, query, pieces.packages)
    const rule = await ruleOf(client, query.companyId, query.partyId)
    const names = await pieceNames(client, query.partyId, [...pieces.rows.map((row) => row.salesOrderLineId), ...boxes.flatMap((box) => box.lines.map((line) => line.salesOrderLineId))])
    const last = (await readPackages(client, { companyId: query.companyId, partyId: query.partyId }, 1, [{ createdAt: 'desc' }, { id: 'desc' }]))[0] ?? null
    return { rows: pieces.rows.filter((row) => row.ready + row.soon + row.packing > 0 || row.inPackages.length > 0), boxes, rule, names, last }
  })
  const { boxes, rule, last } = read
  const names = await pictured(caller, read.names, () => query.partyId)
  return {
    rows: read.rows.map((row) => ({ piece: officePieceView(names, row), ready: row.ready, soon: row.soon, packing: row.packing, readyOn: row.readyOn, inPackages: row.inPackages.map((entry) => ({ id: entry.packageId, seq: entry.seq, quantity: entry.quantity })) })),
    boxes: boxes.map((box) => ({ shipmentId: box.shipmentId, placeName: box.placeName, placeCity: box.placeCity, since: toUtcIso(box.since), whole: wholeIsFree(box), shares: box.lines.map((line) => ({ ...officeShareView(names, line), ...boxShareOf(box, line) })), inPackage: box.inPackage ? { id: box.inPackage.packageId, seq: box.inPackage.seq } : null })),
    couriers: [...rule.couriers],
    last: last && last.toCity !== '' ? { to: { from: last.toFrom, name: last.toName, lines: last.toLines, postcode: last.toPostcode, city: last.toCity, country: last.toCountry, phone: last.toPhone }, courier: { kind: last.courier, name: last.courierName } } : null,
  }
}

/** POST /shipping/packages: the customer called or wrote; the office makes the package and it is confirmed at once. */
export async function makeForCustomer(caller: CommandCaller, body: AskBody & { readonly companyId: string; readonly partyId: string }, idempotencyKey?: string) {
  const place = { companyId: body.companyId, partyId: body.partyId }
  await customerOf(caller, place)
  const { result } = await command(caller, { name: 'packages.make', idempotencyKey, input: body }, async (tools) => {
    await lockCustomer(tools.tx, tenantOf(tools.context), place.partyId)
    const rule = await ruleOf(tools.tx, place.companyId, place.partyId)
    const plan = await planAsk(tools.tx, place, { ...body, shownPrice: undefined }, rule, await companyDay(tools.tx, place.companyId, tools.now), { list: false, locale: 'en' })
    return { packageId: (await makePackage(tools, place, plan, asOffice(caller), 'OFFICE')).id }
  })
  return oneView(caller, result.packageId)
}
