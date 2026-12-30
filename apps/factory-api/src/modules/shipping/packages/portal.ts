import type { FastifyInstance, FastifyRequest } from 'fastify'
import { FILES_MANAGE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Grant } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { SHOWN_SHIPMENT_STATUSES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import type { CustomerPick } from '@nexus/factory-domain/shipping-packages/answers'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import { boxStage, customerMay, isPacked, isRunning, pieceKey, stillAhead, type PackageCourier, type PieceShare } from '@nexus/factory-domain/shipping-packages/rules'
import { PACKAGE_REFUSALS } from '@nexus/factory-domain/shipping-packages/words'
import { takeLabelFile } from '../finish/papers'
import type { CommandTools } from '../../../core/command'
import { SYSTEM_ACTOR_ID, type SystemContext } from '../../../core/context'
import { ifNothingChanged } from '../../../core/nothing-changed'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { portalOf } from '../../../platform/auth/portal/service'
import { requestUpload, systemCallerOf } from '../../../platform/files/files'
import { assertOutsideUploadsOpen } from '../../../platform/files/multipart/outside'
import { normaliseContentType } from '../../../platform/files/rules'
import type { FilesRuntime } from '../../../platform/files/service'
import { knownToCustomerOf } from '../../../platform/threads/chat/known-people'
import { portalSees } from '../../brand-privacy/facts'
import { portalReader, type PortalReader } from '../../sales/portal-orders/access'
import { portalBoxReader } from '../box-receipt/portal'
import { legsOf } from '../warehouse-leg/store'
import { answerChange, askToStop, changeAsk, makePackage, takeBackAsk, undoLast } from './acts'
import { planAsk, type AskBody } from './ask'
import { boxShareOf, customerPieces, freeInBox, pieceNames, warehouseBoxes, wholeIsFree } from './pieces'
import { customerPicturesOf, madeForOf } from './made-for'
import { payerOpenOf, ruleOf, transportFor } from './rule'
import { boxesOfPackages, lockCustomer, readPackage, readPackages, recordStep, refused, stageOfPackage, type Actor, type Locale, type PackageRow } from './store'
import { factsOf, lineIdsOf, portalOrders, portalPieceView, portalShipments, portalView, type PortalFacts } from './views'

/**
 * The customer's side of packages. The wall, as everywhere in the portal: a package is found in the PARTNER scope first (row-level
 * security: the party's own rows), of the portal's company; anything else answers as an unknown one. Only then the tenant's scope is read
 * or written for that one package, as the person, and the command checks the party again. A preview of the portal by the office sends
 * nothing. As long as the company has not switched packages on, every route answers "not open here".
 */

interface Door {
  readonly reader: PortalReader
  readonly locale: Locale
  readonly place: { readonly companyId: string; readonly partyId: string }
  readonly maySend: boolean
}

async function door(app: FastifyInstance, request: FastifyRequest, writes = false): Promise<Door> {
  const reader = portalReader(app, request)
  const { session } = reader
  const locale: Locale = session.person.locale === 'it' ? 'it' : 'en'
  const place = { companyId: session.company.id, partyId: session.partyId }
  if (!(await reader.inTenant((client) => ruleOf(client, place.companyId, place.partyId))).portalOn) refused('CLOSED', locale)
  if (writes && session.preview) refused('PREVIEW', locale)
  // A yes can be a yes to a price: who asks and answers also reads prices.
  const maySend = !session.preview && reader.seesPrices && can(reader.actor, PORTAL_SALES_ORDERS_ASK, place)
  if (writes && !maySend) throw new ForbiddenError()
  return { reader, locale, place, maySend }
}

/** The customer's own package, found in the partner's scope, or not found. */
async function ownPackage(request: FastifyRequest, { place, locale }: Door, packageId: string): Promise<string> {
  const found = isUuid(packageId) ? await request.withClient((client) => client.package.findFirst({ where: { id: packageId, partyId: place.partyId, companyId: place.companyId }, select: { id: true, partyId: true } })) : null
  if (!found || found.partyId !== place.partyId) throw new NotFoundError(PACKAGE_REFUSALS.NOT_FOUND[locale])
  return found.id
}

// ---- reading ---------------------------------------------------------------------------------------------------------------------------

/** What the views need beside the packages: names, pictures, people, the shipments; read in the tenant's scope for this party only. */
async function portalFacts(request: FastifyRequest, { reader, place, maySend }: Door, lineIds: readonly string[], shipmentIds: readonly string[], userIds: readonly string[]): Promise<PortalFacts> {
  const sees = await request.withClient((client) => portalSees(client, { actor: reader.actor, ...place }))
  const read = await reader.inTenant(async (client) => {
    const names = await pieceNames(client, place.partyId, lineIds, reader.locale)
    const ids = [...new Set(userIds)]
    const people = ids.length > 0 ? await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, partyId: true } }) : []
    // Of the factory's people, the customer reads the names of those it was given, never a designer's; any other is "the factory".
    const given = await knownToCustomerOf(client, place.partyId, ids)
    const company = await client.company.findUnique({ where: { id: place.companyId }, select: { currency: true } })
    return {
      names,
      madeFor: await madeForOf(client, place.partyId, lineIds),
      ownPeople: new Set(people.filter((person) => person.partyId === place.partyId).map((person) => person.id)),
      people: new Map(people.filter((person) => person.partyId === place.partyId || (person.partyId === null && given.has(person.id))).map((person) => [person.id, person.displayName])),
      shipments: await portalShipments(client, shipmentIds, place.partyId, portalBoxReader(reader), reader.locale),
      currency: company?.currency ?? 'EUR',
    }
  })
  const pictures = await customerPicturesOf(reader.inTenant, systemCallerOf(request)(reader.session.tenantId), place.partyId, read.names)
  return { ...read, pictures, payerOpen: new Set(), seesAddress: sees.address, maySend }
}

async function viewsOf(request: FastifyRequest, open: Door, packs: readonly PackageRow[]) {
  const facts = await open.reader.inTenant((client) => factsOf(client, packs, serverClock.now(), { where: false }))
  const own = await portalFacts(
    request,
    open,
    lineIdsOf(facts.values()),
    [...facts.values()].flatMap((fact) => fact.boxes.map((box) => box.shipmentId)),
    [...facts.values()].flatMap((fact) => [fact.pack.answeredById, ...fact.steps.map((step) => step.byUserId)].filter((id): id is string => id !== null)),
  )
  const payerOpen = await open.reader.inTenant((client) => payerOpenOf(client, open.place, [...facts.values()]))
  return packs.map((pack) => portalView(facts.get(pack.id)!, { ...own, payerOpen }))
}

async function oneView(request: FastifyRequest, open: Door, packageId: string) {
  const pack = await open.reader.inTenant((client) => readPackage(client, packageId))
  if (!pack || pack.partyId !== open.place.partyId) throw new NotFoundError(PACKAGE_REFUSALS.NOT_FOUND[open.locale])
  return { package: (await viewsOf(request, open, [pack]))[0]! }
}

/** GET /portal/packages/:packageId */
export async function portalPackage(app: FastifyInstance, request: FastifyRequest, packageId: string) {
  const open = await door(app, request)
  return oneView(request, open, await ownPackage(request, open, packageId))
}

const LIST_LIMIT = 200

/** GET /portal/packages: the customer's packages and every other delivery the factory sent it by itself. */
export async function portalPackages(app: FastifyInstance, request: FastifyRequest, tab: 'mine' | 'arrived') {
  const open = await door(app, request)
  const { reader, place } = open
  const now = serverClock.now()
  // The partner's own reads decide what exists for this reader; the rest is read for these ids only.
  const own = await request.withClient(async (client) => ({
    packages: (await client.package.findMany({ where: place, select: { id: true }, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }], take: LIST_LIMIT })).map((row) => row.id),
    sent: (await client.shipment.findMany({ where: { ...place, packageId: null, status: { in: [...SHOWN_SHIPMENT_STATUSES] } }, select: { id: true }, orderBy: [{ id: 'desc' }], take: LIST_LIMIT })).map((row) => row.id),
  }))
  const read = await reader.inTenant(async (client) => {
    const packs = await readPackages(client, { id: { in: own.packages }, partyId: place.partyId }, LIST_LIMIT)
    const boxes = await boxesOfPackages(client, packs)
    const pieces = await customerPieces(client, place)
    const legs = await legsOf(client, own.sent)
    // A shipment that lies in our warehouse is in "Ready to send"; one a package asks for shows as that package.
    const asked = new Set(packs.flatMap((pack) => (pack.state === 'CONFIRMED' ? pack.lines.flatMap((line) => (line.warehouseShipmentId && !line.boxPieces && line.answer !== 'LEFT_OUT' ? [line.warehouseShipmentId] : [])) : [])))
    // Single pieces that left our warehouse with a package stand in that package: a shipment shows only the rest of itself.
    const withPackages = new Map<string, number>()
    for (const pack of packs) for (const line of pack.lines) if (line.warehouseShipmentId && line.warehousePartId) withPackages.set(`${line.warehouseShipmentId}|${pieceKey(line)}`, (withPackages.get(`${line.warehouseShipmentId}|${pieceKey(line)}`) ?? 0) + line.quantity)
    const others = own.sent.filter((id) => !asked.has(id) && !(legs.get(id)?.arrivedAt && !legs.get(id)?.forwardedAt))
    const rows = others.length > 0 ? await client.shipment.findMany({ where: { id: { in: others }, partyId: place.partyId }, select: { id: true, status: true, shipTo: true, lines: { select: { salesOrderLineId: true, size: true, quantity: true, parcelId: true } } }, orderBy: { id: 'desc' } }) : []
    const warehouses = new Map((await client.site.findMany({ where: { id: { in: [...new Set([...legs.values()].map((leg) => leg.warehouseSiteId))] } }, select: { id: true, name: true } })).map((site) => [site.id, site.name]))
    const inWarehouse = await warehouseBoxes(client, place, pieces.packages)
    return { packs, boxes, legs, warehouses, others: rows.map((row) => ({ ...row, lines: summed(row.lines).flatMap((share) => { const quantity = share.quantity - (withPackages.get(`${row.id}|${pieceKey(share)}`) ?? 0); return quantity > 0 ? [{ ...share, quantity }] : [] }) })).filter((row) => row.lines.length > 0), ready: pieces.rows.filter((row) => row.ready > 0).length + pieces.rows.filter((row) => row.soon > 0 && row.readyOn !== null).length + inWarehouse.filter((box) => box.lines.some((line) => freeInBox(box, line) > 0)).length }
  })
  const running = read.packs.filter((pack) => isRunning(stageOfPackage(pack, read.boxes.get(pack.id) ?? [])))
  const sentStage = (row: (typeof read.others)[number]) => {
    const leg = read.legs.get(row.id)
    // On the way to our own warehouse: on the way too, the page says where to.
    return boxStage({ place: 'FACTORY', status: row.status, boxed: 0, labelled: false, sentOn: (leg?.forwardedAt ?? null) !== null })
  }
  const sentRunning = read.others.filter((row) => row.status !== 'DELIVERED')
  const shown = tab === 'mine' ? running : read.packs.filter((pack) => !running.includes(pack))
  const sent = tab === 'mine' ? sentRunning : read.others.filter((row) => row.status === 'DELIVERED')
  const views = await viewsOf(request, open, shown)
  const facts = await portalFacts(request, open, sent.flatMap((row) => row.lines.map((line) => line.salesOrderLineId)), sent.map((row) => row.id), [])
  return {
    asOf: toUtcIso(now),
    packages: views,
    sent: sent.map((row) => {
      const shipment = facts.shipments.get(row.id)
      const leg = read.legs.get(row.id)
      const shares = summed(row.lines)
      const to = row.shipTo !== null && typeof row.shipTo === 'object' ? (row.shipTo as Record<string, unknown>) : {}
      const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
      return {
        shipmentId: row.id,
        stage: sentStage(row),
        orders: portalOrders(facts.names, shares),
        to: facts.seesAddress ? { name: text(to.name), city: text(to.city) } : { hidden: true as const },
        viaWarehouse: leg && !leg.forwardedAt ? (read.warehouses.get(leg.warehouseSiteId) ?? null) : null,
        carrierName: shipment?.row.carrierName ?? null,
        tracking: shipment?.tracking ?? [],
        expectedOn: row.status !== 'DELIVERED' && shipment?.row.expectedDeliveryAt ? toUtcIso(shipment.row.expectedDeliveryAt) : null,
        leftAt: shipment?.row.shippedAt ? toUtcIso(shipment.row.shippedAt) : null,
        arrivedAt: shipment?.row.deliveredAt ? toUtcIso(shipment.row.deliveredAt) : null,
        pieces: shares.reduce((sum, share) => sum + share.quantity, 0),
        shares: shares.map((share) => ({ piece: portalPieceView(facts, share), quantity: share.quantity })),
      }
    }),
    counts: { ready: read.ready, mine: running.length + sentRunning.length, yourYes: read.packs.filter((pack) => pack.state === 'CHANGED').length },
    maySend: open.maySend,
  }
}

/** The pieces of a shipment, each once (a line per box becomes one). */
function summed(lines: readonly PieceShare[]): PieceShare[] {
  const out = new Map<string, PieceShare>()
  for (const line of lines) out.set(pieceKey(line), { salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: (out.get(pieceKey(line))?.quantity ?? 0) + line.quantity })
  return [...out.values()]
}

/**
 * GET /portal/packages/pieces: everything of this customer that can go now or soon, what is asked for already, and its goods in our
 * warehouse. `packageId`: the package it changes; its own pieces then count as free.
 */
export async function portalPieces(app: FastifyInstance, request: FastifyRequest, query: { readonly packageId?: string | undefined }) {
  const open = await door(app, request)
  const { reader, place } = open
  const changing = query.packageId ? await ownPackage(request, open, query.packageId) : null
  const now = serverClock.now()
  const read = await reader.inTenant(async (client) => {
    const pieces = await customerPieces(client, place)
    const boxes = await warehouseBoxes(client, place, pieces.packages)
    const last = (await readPackages(client, { ...place, madeBy: 'CUSTOMER' }, 1, [{ createdAt: 'desc' }, { id: 'desc' }]))[0] ?? null
    return { pieces, boxes, last, rule: await ruleOf(client, place.companyId, place.partyId), today: await companyDay(client, place.companyId, now) }
  })
  const lineIds = [...read.pieces.rows.filter((row) => row.ready + row.soon + row.packing > 0 || row.inPackages.length > 0).map((row) => row.salesOrderLineId), ...read.boxes.flatMap((box) => box.lines.map((line) => line.salesOrderLineId))]
  const facts = await portalFacts(request, open, lineIds, [], [])
  const today = read.today
  const rows = read.pieces.rows.flatMap((row) => {
    const base = { salesOrderLineId: row.salesOrderLineId, sizeKey: row.size, piece: portalPieceView(facts, row) }
    // The package it changes holds its pieces for it: they are free here.
    const mine = row.inPackages.find((entry) => entry.packageId === changing)?.quantity ?? 0
    const mineReady = changing ? Math.min(mine, read.pieces.readyFor(changing, row)) : 0
    const ready = row.ready + mineReady
    const soon = row.soon + mine - mineReady
    return [
      ...(ready > 0 ? [{ ...base, state: 'READY' as const, quantity: ready, readyOn: null, inPackage: null }] : []),
      // A piece with no promised day is not offered: nobody could say when it goes. One that is asked for already stays in its package. One
      // whose day is over is offered without it.
      ...(soon > 0 && (row.readyOn !== null || mine > mineReady) ? [{ ...base, state: 'SOON' as const, quantity: soon, readyOn: stillAhead(row.readyOn, today), inPackage: null }] : []),
      ...row.inPackages.filter((entry) => entry.packageId !== changing).map((entry) => ({ ...base, state: 'IN_PACKAGE' as const, quantity: entry.quantity, readyOn: null, inPackage: { id: entry.packageId, seq: entry.seq } })),
      ...(row.packing > 0 ? [{ ...base, state: 'PACKING' as const, quantity: row.packing, readyOn: null, inPackage: null }] : []),
    ]
  })
  const { last } = read
  return {
    asOf: toUtcIso(now),
    rows,
    boxes: read.boxes.map((box) => ({
      shipmentId: box.shipmentId,
      placeName: box.placeName,
      placeCity: box.placeCity,
      since: toUtcIso(box.since),
      pieces: box.lines.reduce((sum, line) => sum + line.quantity, 0),
      whole: wholeIsFree(box, changing),
      shares: box.lines.map((line) => ({ piece: portalPieceView(facts, line), quantity: line.quantity, ...boxShareOf(box, line, changing) })),
      inPackage: box.inPackage && box.inPackage.packageId !== changing ? { id: box.inPackage.packageId, seq: box.inPackage.seq } : null,
    })),
    couriers: [...read.rule.couriers],
    last: last && facts.seesAddress && last.toCity !== '' ? { to: { from: last.toFrom, name: last.toName, lines: last.toLines, postcode: last.toPostcode, city: last.toCity, country: last.toCountry, phone: last.toPhone }, courier: { kind: last.courier, name: last.courierName } } : null,
    seesAddress: facts.seesAddress,
    maySend: open.maySend,
  }
}

/** POST /portal/packages/price: who pays and how much, for what is ticked now (nothing is written). */
export async function portalPrice(app: FastifyInstance, request: FastifyRequest, body: { readonly lines: readonly string[]; readonly courier: PackageCourier }) {
  const open = await door(app, request)
  const transport = await open.reader.inTenant(async (client) => transportFor(client, { ...open.place, rule: await ruleOf(client, open.place.companyId, open.place.partyId), courier: body.courier, salesOrderLineIds: body.lines }))
  return { payer: transport.payer, decided: transport.decided, price: asMoney('price', transport.price), currency: transport.currency }
}

// ---- the acts ------------------------------------------------------------------------------------------------------------------------------

const personOf = (open: Door): Actor => ({ side: 'CUSTOMER', userId: open.reader.session.userId, workerId: null })

/** One act of the customer on its own package: ONE command in the tenant's scope as the person; the party is checked again inside. */
async function act(app: FastifyInstance, request: FastifyRequest, packageId: string, name: `packages.${string}`, input: Record<string, unknown>, version: number | undefined, idempotencyKey: string | undefined, work: (tools: CommandTools, open: Door) => Promise<unknown>) {
  const open = await door(app, request, true)
  const found = await ownPackage(request, open, packageId)
  const { session } = open.reader
  const { auth } = portalOf(app)
  await auth
    .command(auth.contextFor(request, session.tenantId, session.userId), { name, idempotencyKey, input: { packageId, ...input, sessionId: session.id }, record: { type: 'Package', id: found, ...(version === undefined ? {} : { expectedVersion: version }) } }, async (tools) => {
      const pack = await readPackage(tools.tx, found)
      if (!pack || pack.partyId !== session.partyId) throw new NotFoundError(PACKAGE_REFUSALS.NOT_FOUND[open.locale])
      await work(tools, open)
      return { packageId: found }
    })
    .catch(ifNothingChanged(() => null))
  return oneView(request, open, found)
}

/** POST /portal/packages: the customer sends its package to the factory. */
export async function portalAsk(app: FastifyInstance, request: FastifyRequest, body: AskBody, idempotencyKey?: string) {
  const open = await door(app, request, true)
  const { session } = open.reader
  const { auth } = portalOf(app)
  const outcome = await auth.command(auth.contextFor(request, session.tenantId, session.userId), { name: 'packages.send', idempotencyKey, input: { ...body, sessionId: session.id } }, async (tools) => {
    await lockCustomer(tools.tx, session.tenantId, session.partyId)
    const rule = await ruleOf(tools.tx, open.place.companyId, open.place.partyId)
    const plan = await planAsk(tools.tx, open.place, body, rule, await companyDay(tools.tx, open.place.companyId, tools.now), { list: true, locale: open.locale })
    return { packageId: (await makePackage(tools, open.place, plan, personOf(open), 'CUSTOMER')).id }
  })
  return oneView(request, open, outcome.result.packageId)
}

/** PUT /portal/packages/:packageId: it changes it; the factory answers again. */
export const portalChange = (app: FastifyInstance, request: FastifyRequest, packageId: string, body: AskBody & { readonly version?: number | undefined }, idempotencyKey?: string) =>
  act(app, request, packageId, 'packages.change', { ...body }, body.version, idempotencyKey, async (tools, open) => {
    await lockCustomer(tools.tx, open.reader.session.tenantId, open.place.partyId)
    const pack = (await readPackage(tools.tx, packageId))!
    // What is packed can not change; say so before the pieces are looked at.
    const boxes = (await boxesOfPackages(tools.tx, [pack])).get(pack.id) ?? []
    if (isPacked(boxes)) refused('BEING_PACKED', open.locale)
    if (!customerMay(stageOfPackage(pack, boxes), false).change) refused('NOT_NOW', open.locale)
    const rule = await ruleOf(tools.tx, open.place.companyId, open.place.partyId)
    const plan = await planAsk(tools.tx, open.place, body, rule, await companyDay(tools.tx, open.place.companyId, tools.now), { own: pack, list: true, locale: open.locale })
    await changeAsk(tools, packageId, plan, personOf(open), open.locale)
  })

/** POST …/take-back */
export const portalTakeBack = (app: FastifyInstance, request: FastifyRequest, packageId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string) =>
  act(app, request, packageId, 'packages.takeBack', { ...body }, body.version, idempotencyKey, (tools, open) => takeBackAsk(tools, packageId, personOf(open), open.locale))

/** POST …/answer: yes, with one of the offered ways for each missing piece (none said: the factory's first one). */
export const portalAnswer = (app: FastifyInstance, request: FastifyRequest, packageId: string, body: { readonly version?: number | undefined; readonly picks: readonly CustomerPick[] }, idempotencyKey?: string) =>
  act(app, request, packageId, 'packages.answerChange', { ...body }, body.version, idempotencyKey, (tools, open) => answerChange(tools, packageId, body.picks, personOf(open), open.locale))

/** POST …/undo: the customer's own last act, while nothing happened after it. */
export const portalUndo = (app: FastifyInstance, request: FastifyRequest, packageId: string, body: { readonly stepId: string }, idempotencyKey?: string) =>
  act(app, request, packageId, 'packages.undo', { ...body }, undefined, idempotencyKey, (tools, open) => undoLast(tools, packageId, body.stepId, personOf(open), open.locale))

/** POST …/stop: a first piece lies in a box; the factory is asked to stop. */
export const portalStop = (app: FastifyInstance, request: FastifyRequest, packageId: string, body: { readonly words: string | null }, idempotencyKey?: string) =>
  act(app, request, packageId, 'packages.askToStop', { ...body }, undefined, idempotencyKey, (tools, open) => askToStop(tools, packageId, body.words, personOf(open), open.locale))

// ---- the customer's own label ----------------------------------------------------------------------------------------------------------------

const LABEL_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
const LABEL_MAX_BYTES = 10 * 1_048_576

/** The tenant's system holding files.upload and files.manage over this company and this customer only. */
function labelUploader(request: FastifyRequest, open: Door): FastifyRequest {
  const view = Object.create(request) as FastifyRequest
  const grant: Grant = { permissions: [FILES_UPLOAD, FILES_MANAGE], companies: [open.place.companyId], sites: 'all', parties: [open.place.partyId] }
  const context: SystemContext = Object.freeze({ audience: 'system', tenantId: open.reader.session.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: String(request.id), grants: [grant] })
  view.factoryContext = context
  return view
}

async function takesLabel(open: Door, packageId: string): Promise<PackageRow> {
  const read = await open.reader.inTenant(async (client) => {
    const pack = (await readPackage(client, packageId))!
    return { pack, boxes: (await boxesOfPackages(client, [pack])).get(pack.id) ?? [] }
  })
  if (read.pack.courier !== 'OWN_LABEL') refused('NOT_NOW', open.locale)
  // A label may still come while the boxes are packed: until they leave.
  if (read.boxes.some((box) => box.status !== 'DRAFT' && box.status !== 'PACKED' && !(box.place === 'OUR_WAREHOUSE' && !box.sentOn))) refused('LEFT', open.locale)
  return read.pack
}

/** POST …/label: the label's file is announced (a PDF or a picture); the browser then sends it to the address of the answer. */
export async function portalLabel(files: FilesRuntime, app: FastifyInstance, request: FastifyRequest, packageId: string, body: { readonly originalName: string; readonly contentType: string; readonly sizeBytes: number; readonly sha256: string }, idempotencyKey?: string) {
  const open = await door(app, request, true)
  const pack = await takesLabel(open, await ownPackage(request, open, packageId))
  await assertOutsideUploadsOpen(request)
  const contentType = normaliseContentType(body.contentType)
  if (!LABEL_TYPES.includes(contentType) || body.sizeBytes > LABEL_MAX_BYTES) throw new ValidationError(PACKAGE_REFUSALS.LABEL_FILE[open.locale], [{ path: 'body/contentType', message: PACKAGE_REFUSALS.LABEL_FILE[open.locale] }])
  const answer = await requestUpload(
    files,
    labelUploader(request, open),
    { companyId: open.place.companyId, recordType: 'Package', recordId: pack.id, kind: contentType === 'application/pdf' ? 'DOCUMENT' : 'ATTACHMENT', originalName: body.originalName, contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, visibility: ['OFFICE', 'PARTNER'], partyId: open.place.partyId, category: 'CUSTOMER_LABEL' },
    idempotencyKey,
  )
  return { file: { id: answer.file.id, originalName: answer.file.originalName, sizeBytes: answer.file.sizeBytes, status: answer.file.status }, upload: answer.upload }
}

/** POST …/label/:fileId/complete: the file came; it is the package's label now (the one before stays in its files). */
export async function portalLabelDone(files: FilesRuntime, app: FastifyInstance, request: FastifyRequest, packageId: string, fileId: string, idempotencyKey?: string) {
  const open = await door(app, request, true)
  const pack = await takesLabel(open, await ownPackage(request, open, packageId))
  const uploader = labelUploader(request, open)
  const file = isUuid(fileId) ? await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: 'Package', recordId: pack.id, partyId: open.place.partyId }, select: { id: true } })) : null
  if (!file) throw new NotFoundError(open.locale === 'it' ? 'File non trovato.' : 'File not found.', 'Il file non si trova.')
  await takeLabelFile(files, uploader, file.id, idempotencyKey, () => refused('LABEL_UNREADABLE', open.locale))
  if (pack.labelFileId === file.id) return oneView(request, open, pack.id)
  return act(app, request, pack.id, 'packages.label', { fileId: file.id }, undefined, idempotencyKey ? `${idempotencyKey}:label`.slice(0, 128) : undefined, async (tools) => {
    await tools.tx.package.update({ where: { id: pack.id }, data: { labelFileId: file.id }, select: { id: true } })
    const now = (await readPackage(tools.tx, pack.id))!
    await recordStep(tools, pack.id, { kind: 'LABEL', by: personOf(open), from: now.state })
  })
}
