import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { REF_MIN_SYMBOLS } from '@nexus/factory-domain/numbering/scan-id'
import { PRODUCTION_BASKETS_MOVE, PRODUCTION_BASKETS_ROUTE } from '@nexus/factory-domain/production/baskets/permissions'
import { basketPlace, effectiveMoves, lastMove, sentBackOf, standingForStart, type BasketPlace, type MoveFact } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute, ownRoute, type RouteMarks } from '@nexus/factory-domain/production/baskets/route'
import { basketMaterialOf } from '@nexus/factory-domain/production/baskets/label'
import { ACCESS_ASK_CODE, floorGroupOf } from '@nexus/factory-domain/production/baskets/signals'
import { hereDepartmentOf, hereOf, nextOfPlace, stepStates, type DepartmentLook } from '@nexus/factory-domain/production/baskets/steps'
import { PRODUCTION_BUNDLES_VIEW } from '@nexus/factory-domain/production/bundles/permissions'
// owr-a-ns5 (no-stops S5): who may sign "No photo possible" on a photo step (checklists/tick.ts's signer).
import { PRODUCTION_SCAN_OVERRIDE } from '@nexus/factory-domain/production/guards/permissions'
import { standingTicks } from '@nexus/factory-domain/production/checklists/rules'
import { checkedBasketOf, pointsTicked, stepDone } from '@nexus/factory-domain/quality/final/tiles'
import { garmentsAt, leftAfterCount } from '@nexus/factory-domain/production/baskets/garments'
import { garmentsAtCheck } from '@nexus/factory-domain/quality/release/basket'
import { inspectionStateOf, isPastQuality, uncheckedOf } from '../../quality/final/waits-inspection'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD, QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { CAME_BACK_REASON, standingKey, standingScans, voidedIds, type ScanFact, type ScanOperation } from '@nexus/factory-domain/production/scans/rules'
import { openStretchOf, stretchesOf, takeOverAnywayOf } from '@nexus/factory-domain/production/terminal/rules'
import { floorFaceOf, type LogActorRow } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { basketHoldsOnScan } from '../../quality/holds/checks'
// owr-s5-c15-fold (BLOCKS.md C12, C13, C19): the basket's passes and what this reader may pass.
import { CODE_OF_KIND, passable } from '@nexus/factory-domain/production/baskets/pass'
import { firstPieceAt } from '../terminal/first-piece'
import { mayPassKind } from './pass-rights'
import { readBundle } from '../bundles/store'
import { bundleFlowOf } from '../bundles/flow'
import { readTicks } from '../checklists/store'
import { basketStepsAt, ticksThatCount } from '../checklists/tiles'
import { netReleasedOf, standingChecksOf } from '../../quality/final/basket-check'
import { checkRightsOf, checkStandingOf, readFinalHeader } from './check-state'
import { myWorkMessages } from '../dispatch/mywork-messages'
import { floorOrOffice, systemView } from '../scans/access'
import { readCorrectionRequests } from '../scans/corrections-store'
import { workStationOf, readBundleScans, readOperations, siteTimeZone, workerNames, type OperationRow, type Reader } from '../scans/store'
import { bundleCard } from '../scans/views'
import { scanSubjectFor } from '../settings/subject'
import { readMembers, readOperationRows } from '../terminal/store'
import { stateView, subjectOf } from '../terminal/timing'
import { giveDays, givenToday } from '../dispatch/gives'
import { helpedTeamOf, isOwnTeam } from './helped-team'
import type { BasketView, HISTORY_KINDS } from './contract'
import { measuresHere } from './measures-in-hand'
import { newCountWaits } from './new-count-waits'
import { lineOwnFactsOf } from './own-facts'
import { shownPictures } from './pictures'
import { withoutName } from '@nexus/factory-domain/production/baskets/person-left-out'
import { fittedProfileOf, measuredPersonsOf, toMeasureOf } from './to-measure'
// owr-s5-6 (F2, F4): the help-take's history line; the basket's floor photos.
import { HELP_TAKE_NOTE } from './help-take-contract'
// owr-s5-14 (walk 19): the ask the page shows — the open one, else the newest answered one.
import { answerPicturesOf } from '../calls/answer-pictures'
import { heardOfCall, type HeardWords } from '../calls/heard'
import { askOf, flagOf } from './ask-flag'
import { basketPhotoCount } from './photo-count'
// owr-s5-24 step 1: the name's rule lives in ./name (the floor note and the photo count read it too).
import { refOfCode } from './name'
import { addableDepartments } from './route-edits'
// owr-s5-41: the take over's two teams — the basket's (basketTeamOf, the one rule) and the one the reader leads (./team.ts leaderTeam).
import { leadsOf } from './need-to-know'
import { leaderTeam } from './team'
import { asUnknownBasket, basketTeamOf, basketTeamsOf, basketWordsFor, type CallRow, departmentLooks, designWordsOf, type EditRow, hereOfDevice, type MoveRow, NOT_A_BASKET_WORDS, orderFactsOf, readBasketRow, readCalls, readEdits, readFirstFlags, readLate, readMoves, smallPartsOf, stepDepartments, teamLook, teamOfWorker } from './store'

/**
 * GET /production/baskets/:bundleId (owb- order workflow, S5 fl1; LF _owb-fl-common.md § 3 "fl1"; build/briefs/owb-fl1.md steps
 * 1, 3, 4): one basket, on a phone or in the office.
 *
 *   who      the floor with production.scan at its device's own site; the office with production.bundles.view within its
 *            grants (the work order's company, site and customer: the brand wall of scans/access mayScan). The scan card
 *            (scans/views bundleCard) is CALLED with that right, never copied: it answers an unknown basket, another site's
 *            or another customer's as not found (404)
 *   what     the card's facts (code, cell, work order, refusal, first piece), then the basket's own: its route and place
 *            (factory-domain baskets: basketRoute / basketPlace — with no edit and no move exactly today's answers), each
 *            step's department, the phone's department against the route (settle 2, 8), the work state of the step it is
 *            at (the terminal's), the hold (pick B: today's words of holdOnScan, or the first piece the step waits for;
 *            `can.start` false), the flags ("Do this first", "Will be late", the open problem and ask, the newest answer),
 *            the quality step's ticks and photos, the office's notes for the floor of its work order, its history in the
 *            floor's words (the base's floorFaceOf: "You", "Office", a department, never a name), the design page link
 *   walls    the customer's CODE only, never its name, and no price (the floor role reads no party: the order facts come
 *            through the tenant's system view after these checks); a worker's name only in `basket.worker`, where the site allows it (owb-fl-lm8); a restricted
 *            order (SalesOrder.floorRestricted, "need to know") shows its basket to the team leader and to the people given it
 *            by name — anyone else reads `restricted: 'RESTRICTED'` with no picture, no notes and no design page
 *
 * The office reads the same answer (no phone department, no notes: the office has the work order's thread).
 *
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, row 29): `basket.words.label` says what the basket is (the product's name and
 * the part it carries: factory-domain baskets/label, as every basket row says it); `basket.salesOrderNumber` is its order's
 * office number (the office window shows it, not the work order's); `basket.worker` who holds it now — a name only where the
 * site names workers (the floor: scanSubject WORKER; the office: the people worker gate, as the Board's card), `mine` for the
 * reader's own.
 *
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md row 4): `basket.words.leather` says what the basket is made of — its cell's colourway's
 * name, as the order page says a line's Material (factory-domain baskets/label basketMaterialOf); null when it names nothing.
 *
 * owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 4; design plan.md § 5zi C; P/oplus.js custSays): `basket.ownColumns` carries the
 * customer's own columns of the basket's order line ("Made to measure", "Remake", "The customer says: …") — read only through S1's
 * reader (./own-facts lineOwnFactsOf), in the same scope as the order facts; a Yes only, a number as its text, no money, no name;
 * none on a restricted basket.
 */

const IN_CALLS = ['SENT', 'SEEN', 'ON_THE_WAY'] as const
/** The words S3's "Print again → A small change" writes on the work order's floor note (owb-ss2's fixed wording). */
const DESIGN_CHANGED = /^The design changed:/
const FLOOR_LEAD = 'floor.lead'
/** The design page: today's floor instructions screen; the phone hands it the basket (settle 11). */
const DESIGN_PAGE = '/floor/instructions'

type History = BasketView['history'][number]
type HistoryKind = (typeof HISTORY_KINDS)[number]

/** The right this caller reads a basket with, or a 403 in words. owr-s5-20 step 7: the design sheet's read asks the same (./design.ts). */
export function readingRight(context: FloorContext | OfficeContext) {
  const actor = actorOf(context)
  if (context.audience === 'floor') {
    if (holds(actor, PRODUCTION_SCAN)) return PRODUCTION_SCAN
    throw new ForbiddenError('A basket is read on a floor device signed in to scan.', 'Un cesto si legge da un dispositivo di reparto, dopo l’accesso.')
  }
  if (holds(actor, PRODUCTION_BUNDLES_VIEW)) return PRODUCTION_BUNDLES_VIEW
  throw new ForbiddenError('Reading a basket needs the right to see where the bundles are.', 'Per leggere un cesto serve il permesso di vedere dove sono i cesti.')
}

/**
 * owr-s5-19 step 7 (look row W-5; design walk 5: Omar types "B-0405" and the basket opens): a basket's NAME as the floor shows it —
 * "B-" and the running part of its card code (the print's basketNoOf, the web's floor/basket/model basketNameOf: the third part of
 * `BN-<tag>-<ref>-<check>`). Its running part: 1 to 8 letters or digits.
 */
export const BASKET_NAME = /^B-([0-9A-Z]{1,8})$/

/** Its number typed alone ("1", "000001"). */
const NUMBER_ALONE = /^\d{1,8}$/
const LONGEST_REF = 8

/** The running part a basket's name names ("B-0001J2" → "0001J2"), or null: no name (a code, an id, anything else). */
export const nameRefOf = (value: string): string | null => BASKET_NAME.exec(value.trim().toUpperCase())?.[1] ?? null
/**
 * Where a number can stand in a code: in the middle of a ticket's, which writes 6 signs or more, or at the end of a 3-part code. One sign at the
 * end is a ticket's check sign, and a short middle part is the factory's own tag: both stand in very many codes, and name no basket.
 */
const partInCode = (part: string) => [...(part.length >= REF_MIN_SYMBOLS ? [{ code: { contains: `-${part}-` } }] : []), ...(part.length > 1 ? [{ code: { endsWith: `-${part}` } }] : [])]
/** What a person typed for a basket: its name, or its number alone; null: something else (a code). */
const typedRefOf = (value: string): string | null => nameRefOf(value) ?? NUMBER_ALONE.exec(value.trim())?.[0] ?? null

/**
 * The code the request names: a basket's id (read at the caller's site) or its ticket's code. owr-s5-19 step 7: or the basket's NAME
 * ("B-0001J2"), read as the card code of the ONE basket in the reader's own scope (row-level security; the floor: its own site) whose
 * code it names; none or more than one: the name as it is (not found). The brand wall stays the card's (bundleCard): another site's or
 * customer's basket answers not found, by its name as by its code. owr-s5-20 step 7: the design sheet's read takes it too (./design.ts).
 */
export async function codeOf(caller: CommandCaller, value: string, siteId: string | null = null): Promise<string> {
  if (!isUuid(value)) {
    const ref = typedRefOf(value)
    if (ref === null) return value
    // owr-s5-19 step 15: the ref as a whole code part — a ticket's middle part (`BN-<tag>-<ref>-<check>`) or a 3-part code's last one
    // (`SEED-BN-0002`, whose name the floor shows as "B-0002" too) — so a short ref ("B-1") cannot fill the take with codes that only
    // contain it. refOfCode below keeps only the codes whose THIRD part it is. Nobody types the zeros in front: "1" is B-000001.
    const parts = Array.from({ length: LONGEST_REF - ref.length + 1 }, (_, zeros) => '0'.repeat(zeros) + ref)
    const rows = await caller.withClient((db) => db.bundle.findMany({ where: { ...(siteId ? { siteId } : {}), OR: parts.flatMap(partInCode) }, select: { code: true }, take: 20 }))
    const codes = [...new Set(rows.map((row) => row.code))]
    // The very number first; then the same one with zeros in front.
    const exact = codes.filter((code) => refOfCode(code) === ref)
    const named = exact.length > 0 ? exact : codes.filter((code) => parts.includes(refOfCode(code) ?? ''))
    return named.length === 1 ? named[0]! : value
  }
  const row = await caller.withClient((db) => db.bundle.findUnique({ where: { id: value }, select: { code: true } }))
  if (!row) throw new NotFoundError(NOT_A_BASKET_WORDS)
  return row.code
}

/** The newest open call of a group (PROBLEM, ASK), as the page shows it. owr-s5-14: the shape is ./ask-flag.ts flagOf. */
function callOf(calls: readonly CallRow[], group: 'PROBLEM' | 'ASK', now: Date, deviceId: string | null) {
  const call = calls.find((row) => (IN_CALLS as readonly string[]).includes(row.status) && floorGroupOf(row.typeCode) === group)
  return call ? flagOf(call, now, deviceId) : null
}

/** With who has it now, for a floor device, while nobody comes yet (../calls/heard.ts). */
async function withHeard<Flag extends { readonly callId: string; readonly state: string }>(caller: CommandCaller, flag: Flag | null): Promise<(Flag & { readonly heard: HeardWords | null }) | null> {
  if (!flag) return null
  return { ...flag, heard: caller.factoryContext?.audience === 'floor' && flag.state === 'SENT' ? await heardOfCall(caller, flag.callId) : null }
}

/** "I need my leader": the usual call of every site (factory-domain calls/usual). */
const LEADER_CALL_CODE = 'TEAM_LEADER'

/**
 * owr-s5-15: the one-tap "Ask the team leader" of a locked basket — the site's ACTIVE ASK_ACCESS type; a site without it calls the team leader
 * with the basket ("I need my leader"), so the button always asks with one tap (null: the site has neither),
 * and whether an ask of this person (the call names them) or of this device waits on the basket. Read in the floor's own scope: its
 * site's types and the basket's calls only; nothing of another person goes back (a yes or no of the reader's own).
 */
async function accessOf(db: Reader, floor: { readonly actorId: string; readonly deviceId: string }, siteId: string, calls: readonly CallRow[]): Promise<NonNullable<BasketView['access']>> {
  const types = await db.helpCallType.findMany({ where: { siteId, code: { in: [ACCESS_ASK_CODE, LEADER_CALL_CODE] }, active: true }, select: { id: true, code: true } })
  const type = types.find((one) => one.code === ACCESS_ASK_CODE) ?? types[0]
  const asked = calls.some((row) => (row.typeCode === ACCESS_ASK_CODE || row.typeCode === type?.code) && (IN_CALLS as readonly string[]).includes(row.status) && (row.workerId === floor.actorId || row.deviceId === floor.deviceId))
  return { typeId: type?.id ?? null, asked }
}

/** The basket's history (reports that stand, moves, route edits), oldest first, in the floor's words. */
function historyOf(input: { readonly reports: readonly { readonly serverTime: Date; readonly workOrderOperationId: string; readonly workerId: string | null; readonly deviceId: string | null }[]; readonly moves: readonly MoveRow[]; readonly edits: readonly EditRow[]; readonly helps?: readonly { readonly createdAt: Date; readonly workerId: string | null; readonly workOrderOperationId: string | null }[]; readonly departmentNo: (operationId: string | null) => number | null; readonly viewerWorkerId: string | null }): History[] {
  const MOVE_WHAT: Record<MoveRow['kind'], HistoryKind> = { FORWARD: 'MOVED_FORWARD', BACK: 'MOVED_BACK', TAKEN_HERE: 'TAKEN_HERE', UNDO: 'MOVE_UNDONE' }
  const EDIT_WHAT: Record<EditRow['kind'], HistoryKind> = { SKIP: 'STEP_SKIPPED', PUT_BACK: 'STEP_PUT_BACK', ADD: 'STEP_ADDED', NORMAL: 'ROUTE_NORMAL' }
  const actor = (row: { readonly workerId: string | null; readonly deviceId: string | null; readonly userId?: string | null }, operationId: string | null): LogActorRow => ({
    audience: row.workerId || row.deviceId ? 'FLOOR' : 'OFFICE',
    actorId: row.workerId ?? row.userId ?? '',
    actorName: null,
    departmentNo: input.departmentNo(operationId),
  })
  const lines = [
    ...input.reports.map((row) => ({ at: row.serverTime, what: 'DONE' as HistoryKind, operationId: row.workOrderOperationId as string | null, toOperationId: null as string | null, actor: actor(row, row.workOrderOperationId) })),
    ...input.moves.map((row) => ({ at: row.serverTime, what: MOVE_WHAT[row.kind], operationId: row.fromOperationId, toOperationId: row.toOperationId, actor: actor(row, row.toOperationId ?? row.fromOperationId) })),
    ...input.edits.map((row) => ({ at: row.serverTime, what: EDIT_WHAT[row.kind], operationId: row.kind === 'NORMAL' ? null : row.operationId, toOperationId: null, actor: actor(row, row.kind === 'NORMAL' ? null : row.operationId) })),
    // owr-s5-6 (F2): "Helped another team" — a worker of another team took the basket (./help-take.ts).
    ...(input.helps ?? []).map((row) => ({ at: row.createdAt, what: 'HELPED_OTHER_TEAM' as HistoryKind, operationId: row.workOrderOperationId, toOperationId: null as string | null, actor: actor({ workerId: row.workerId, deviceId: null }, row.workOrderOperationId) })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())
  const faces = floorFaceOf(
    lines.map((line) => line.actor),
    { viewerWorkerId: input.viewerWorkerId },
  )
  return lines.map((line, index) => {
    const face = faces[index]!
    const who = face.face === 'YOU' || face.face === 'OFFICE' || face.face === 'DEPARTMENT' || face.face === 'SYSTEM' ? face.face : 'OFFICE'
    return { at: toUtcIso(line.at), what: line.what, operationId: line.operationId, toOperationId: line.toOperationId, who: { face: who, departmentNo: face.departmentNo } }
  })
}

/**
 * The new count of a basket that came back (./new-count-waits.ts): `waits` until it is answered, wherever the basket is by now, with the garments that
 * are left once the answer is yes; to a team leader also a count somebody asked to correct; `refused` when the answer was no since it last came back here and nothing was asked since.
 */
async function newCountOf(
  caller: CommandCaller,
  basket: { readonly bundle: { readonly id: string; readonly code: string }; readonly route: readonly ScanOperation[]; readonly flow: { readonly quantity: number; readonly standing: ReadonlyMap<string, ScanFact> }; readonly scans: readonly ScanFact[]; readonly place: BasketPlace; readonly moves: readonly MoveFact[] },
  readerId: string | null,
  leads: boolean,
): Promise<{ readonly waits: BasketView['countWaits']; readonly refused: boolean }> {
  const { place, moves, scans } = basket
  const waiting = await caller.withClient((client) => newCountWaits(client, scans))
  // A count somebody asked to correct stops nothing here; the team leader is led to this page for their yes (the row of their home), so they find it here.
  const asked = waiting === null && leads ? ((await caller.withClient((client) => readCorrectionRequests(client, { scanIds: [...standingScans(scans).values()].map((scan) => scan.id), status: 'PENDING' }))).at(-1) ?? null) : null
  if (asked) return { waits: { requestId: asked.id, version: asked.version, good: asked.goodQuantity, scrap: asked.scrapQuantity, rework: asked.reworkQuantity, lines: asked.defects.map(({ kind, reason, quantity }) => ({ kind, reason, quantity })), mine: readerId !== null && asked.askedById === readerId }, refused: false }
  if (waiting) {
    const counts = { goodQuantity: waiting.goodQuantity, scrapQuantity: waiting.scrapQuantity, reworkQuantity: waiting.reworkQuantity }
    const good = leftAfterCount(basket.bundle, basket.route, waiting.workOrderOperationId, basket.flow, counts)
    return { waits: { requestId: waiting.id, version: waiting.version, good, scrap: waiting.scrapQuantity, rework: waiting.reworkQuantity, lines: waiting.defects.map(({ kind, reason, quantity }) => ({ kind, reason, quantity })), mine: readerId !== null && waiting.askedById === readerId }, refused: false }
  }
  const cameBack = lastMove(moves)
  const counted = place.how !== 'MOVE' || cameBack === null ? undefined : [...standingScans(scans).values()].find((scan) => scan.workOrderOperationId === place.operationId)
  if (!counted) return { waits: null, refused: false }
  const last = (await caller.withClient((client) => readCorrectionRequests(client, { scanIds: [counted.id] })))
    .filter((request) => request.reason === CAME_BACK_REASON && Date.parse(request.serverTime) > cameBack!.serverTime.getTime())
    .sort((a, b) => a.serverTime.localeCompare(b.serverTime))
    .at(-1)
  return { waits: null, refused: last?.status === 'REFUSED' }
}

/** GET /production/baskets/:bundleId (see the file's head). */
export async function readBasket(caller: CommandCaller, bundleIdOrCode: string, query: { readonly via?: 'scan' | 'tap' | undefined } = {}): Promise<BasketView> {
  const context = floorOrOffice(caller)
  const actor = actorOf(context)
  const right = readingRight(context)
  const floor = context.audience === 'floor' ? context : null
  // The card answers another site's or customer's basket as not found: in the basket's words, as an unknown one (the brand wall).
  const card = await asUnknownBasket(NOT_A_BASKET_WORDS, async () => bundleCard(caller, { code: await codeOf(caller, bundleIdOrCode, floor?.siteId ?? null) }, right))
  const bundleId = card.bundle.id
  const workOrderId = card.workOrder.id
  const now = serverClock.now()
  const days = floor ? await giveDays(caller, card.workOrder.siteId, now) : []

  const facts = await caller.withClient(async (db: Reader) => {
    const bundle = await readBundle(db, bundleId)
    const own = await readBasketRow(db, bundleId)
    if (!bundle || !own) throw new NotFoundError(NOT_A_BASKET_WORDS)
    const operations = await readOperations(db, workOrderId)
    const scans = await readBundleScans(db, bundleId)
    const flow = await bundleFlowOf(db, bundle, operations, standingScans(scans))
    const moves = (await readMoves(db, [bundleId])).get(bundleId) ?? []
    const edits = (await readEdits(db, [bundleId])).get(bundleId) ?? []
    const route = basketRoute(operations, edits)
    const place = basketPlace(route, flow.standing, bundleId, moves)
    const departments = await departmentLooks(db)
    const stepDepartment = await stepDepartments(db, workOrderId, operations, departments)
    const header = await db.workOrder.findUnique({ where: { id: workOrderId }, select: { styleId: true, dueDate: true, siteId: true, companyId: true } })
    const here = floor ? await hereOfDevice(db, floor.deviceId, departments) : { departmentId: null, stationId: null, picked: false, stationKind: null }
    const calls = await readCalls(db, { bundleId }, 50)
    const late = (await readLate(db, [workOrderId])).find((row) => row.bundleId === bundleId || row.bundleId === null) ?? null
    const first = (await readFirstFlags(db, [bundleId])).has(bundleId)
    // The work state of the step it is at, in the viewer's words (the terminal's: its own clock, mine or another's).
    const stationId = floor ? await workStationOf(db, floor.deviceId) : null
    const scanSubject = await scanSubjectFor(db, card.workOrder.siteId)
    const subject = floor ? subjectOf({ context: floor, stationId, scanSubject }) : { workerId: null, stationId: null }
    const timingRows = place.operationId ? await readOperationRows(db, bundleId, place.operationId) : []
    const timing = place.operationId ? stateView(timingRows, subject, await readMembers(db, timingRows.map((row) => row.id))) : null
    // The quality check of the step it is at: its steps and what stands of them (a tick carries its photo: TICK's fileId).
    // The final check's points are tiles among them (checklists/tiles.ts); the ticks that count are those since it was last sent back.
    const at = place.operationId && header ? await basketStepsAt(db, { workOrder: { id: workOrderId, styleId: header.styleId, companyId: header.companyId }, route, operationId: place.operationId, bundleId, moves }) : null
    const steps = at?.steps ?? []
    const ticks = at && place.operationId && steps.length > 0 ? ticksThatCount(at, await readTicks(db, bundleId, place.operationId)) : []
    const checked = checkedBasketOf(bundleId, route, moves)
    const standingCheck = own.part === null ? ((await standingChecksOf(db, [checked])).get(bundleId) ?? null) : null
    // What a press here would sign (./check-once.ts).
    const garments = checked.passStepId === null ? flow.quantity : Math.max(0, garmentsAtCheck(bundle, route, checked.passStepId, flow) - (await netReleasedOf(db, bundleId)))
    // How many garments reached the step it is at: a bad one counted before it is no garment to count here.
    const atStep = garmentsAt(bundle, route, place.operationId, flow)
    const finalHeader = await readFinalHeader(db, workOrderId)
    const workerTeam = floor && scanSubject === 'WORKER' ? await teamOfWorker(db, floor.actorId, new Date(`${businessDate(now, await siteTimeZone(db, card.workOrder.siteId))}T00:00:00.000Z`)) : null
    const helpTeam = workerTeam === null || !floor ? null : await helpedTeamOf(db, floor, businessDate(now, await siteTimeZone(db, card.workOrder.siteId)))
    // S5 N25 (G1): given to this worker TODAY (dispatch/gives.ts): a give of another day opens nothing (need to know, another team's basket).
    // While its release waits it is still the quality step's: who was given that step finishes it.
    const given = floor ? await givenToday(db, { siteId: card.workOrder.siteId, workerId: floor.actorId, bundleId, workOrderId, operationId: place.operationId ?? (standingCheck?.release === null ? checked.passStepId : null), days }) : false
    // owr-s5-6 (F2): the help-takes of the basket (their note says so), for its history.
    const helps = await db.dispatchAssignment.findMany({ where: { bundleIds: { has: bundleId }, note: HELP_TAKE_NOTE }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 20, select: { createdAt: true, workerId: true, workOrderOperationId: true } })
    // owb-fl-lm8: what the basket is (the product's name, the part it carries) and who holds it now (the open stretch at its step).
    const label = (await basketWordsFor(db, [{ id: bundleId, workOrderId, quantity: card.bundle.quantity, part: own.part }])).get(bundleId)?.label ?? null
    const holderId = timing && timing.state !== 'NOT_STARTED' && timing.state !== 'REPORTED' ? (openStretchOf(stretchesOf(timingRows))?.workerId ?? null) : null
    return { bundle, own, operations, scans, flow, moves, edits, route, place, departments, stepDepartment, header, here, calls, late, first, timing, timingRows, subject, steps, ticks, way: at?.way ?? null, notOnIt: at?.notOnIt ?? [], standingCheck, garments, atStep, finalHeader, workerTeam, helpTeam, given, helps, scanSubject, label, holderId }
  })
  // owr-s5-2 step 5b: small parts by its product type or its profile's mark (a molded part) — the profile through the system view
  // (the floor role reads none); a yes or no of the basket the card already reached.
  const header = facts.header
  const smallParts = header ? await systemView(caller).withClient((db: Reader) => smallPartsOf(db, header.styleId, { profiles: true })) : false

  // What the floor role may not read: through the tenant's system view after the checks above (the office: its own client).
  // owb-fl-lm13 (look row 4): the line's own columns too, through S1's reader only (./own-facts).
  const { order, ownFacts, toMeasure, person, repair, altered } = await (floor ? systemView(caller) : caller).withClient(async (db: Reader) => {
    const orderFacts = await orderFactsOf(db, { workOrderId, workOrderSizeId: facts.own.workOrderSizeId })
    const madeTo = (await toMeasureOf(db, [facts.own.workOrderSizeId])).get(facts.own.workOrderSizeId) ?? null
    // Made to one person's measures, at a step where the numbers can open (Pattern, Cutting): the floor's page leaves their name out (./to-measure.ts).
    // At every other step it is read as it was typed: it can belong on the garment.
    const atMeasures = facts.place.operationId !== null && facts.stepDepartment.get(facts.place.operationId)?.workCentreKind === 'CUTTING'
    // An alteration that a fitting asked for: its sheet goes with the garment to every step.
    const fitted = floor ? await fittedProfileOf(db, workOrderId) : null
    const of = floor && ((madeTo && atMeasures) || fitted) ? ((await measuredPersonsOf(db, [facts.own.workOrderSizeId], fitted)).get(facts.own.workOrderSizeId) ?? null) : null
    const own = await lineOwnFactsOf(db, orderFacts)
    const repair = await db.repairOrder.findFirst({ where: { workOrderId }, select: { number: true, problem: true, workWanted: true } })
    return { order: orderFacts, ownFacts: own, toMeasure: madeTo, person: of, repair, altered: repair !== null && (fitted ?? (await fittedProfileOf(db, workOrderId))) !== null }
  })
  // owb-fl-lm8: the holder's name — the floor where its site names workers, the office through the worker gate (the Board's rule).
  const holderName = !facts.holderId
    ? null
    : await systemView(caller).withClient(async (db: Reader) => {
        if (floor) return facts.scanSubject === 'WORKER' ? ((await workerNames(db, [facts.holderId])).get(facts.holderId!) ?? null) : null
        const gate = (await workerGatesFor(db, [card.workOrder.siteId])).at(card.workOrder.siteId)
        return gate.open ? gate.name(facts.holderId, await workerNames(db, [facts.holderId])) : null
      })
  const basketTeamId = basketTeamOf(order.teams, bundleId)
  const team = basketTeamId ? await caller.withClient((db: Reader) => teamLook(db, basketTeamId)) : null

  // Pick B: a hold still refuses the scan (the server's words, the database's triggers untouched).
  // owr-s5-c15-fold (C12, C13, C19): the holds AND the basket's passes (a passed hold does not refuse; `passes` says why it works).
  const placeOperationId = facts.place.operationId
  const { basketHolds, firstPieceNow } = await caller.withClient((db) =>
    db.$transaction(async (tx) => ({
      basketHolds: await basketHoldsOnScan(tx, context, { bundleId, workOrderId }),
      firstPieceNow: placeOperationId ? await firstPieceAt(tx, { workOrderId, bundleId, workOrderOperationId: placeOperationId }) : { refusal: null, covering: [] },
    })),
  )
  const scanHold = basketHolds.refusal
  const firstPieceHeld = card.firstPiece && facts.place.operationId && card.firstPiece.heldOperationIds.includes(facts.place.operationId) ? card.firstPiece : null
  const hold: BasketView['hold'] = scanHold
    ? { kind: scanHold.holdId ? 'QUALITY_HOLD' : 'HOLD', words: scanHold.message, fix: scanHold.fix }
    : firstPieceHeld?.message
      ? { kind: 'FIRST_PIECE', words: firstPieceHeld.message, fix: firstPieceHeld.fix ?? '' }
      : null

  const lead = holds(actor, FLOOR_LEAD)
  // owr-s5-41 (look W-6 `otherpaused`; P/fplus.js:137 floorDock): another worker's PAUSED work at the step here — the team leader of
  // the basket's team may take it over with Start (the terminal's START, factory-domain takeOverOf: the same rule, the same facts). The
  // team the reader leads today is read only then (the tenant's system view: the floor role reads no team).
  // owr-s5-pr2a (BLOCKS.md C20; owr-s5-ov-c3 (e)): ANY team leader of the site, on another worker's PAUSED or RUNNING work — as the START
  // decides it (factory-domain takeOverAnywayOf: another team's basket and running work are its warnings, passed with a reason in the
  // floor's window); another team's RESTRICTED basket outside their need to know never (`restrictedToThem`: terminal/take-over.ts's rule
  // — they lead none of the basket's teams and were not given it — over this read's own facts).
  const openByOther = floor !== null && lead && facts.scanSubject === 'WORKER' && (facts.timing?.state === 'PAUSED' || facts.timing?.state === 'RUNNING') && !facts.timing.mine
  const leaderTeamId = openByOther && floor ? ((await systemView(caller).withClient((db: Reader) => leaderTeam(db, floor, now)))?.id ?? null) : null
  const restrictedToThem = order.floorRestricted && !(leaderTeamId !== null && basketTeamsOf(order.teams, bundleId).includes(leaderTeamId)) && !facts.given
  const takeOverPlace = facts.place.operationId ? facts.operations.find((operation) => operation.id === facts.place.operationId) : undefined
  const mayTakeOver = openByOther && takeOverPlace !== undefined && takeOverAnywayOf({ rows: facts.timingRows, subject: facts.subject, place: { bundleCode: card.bundle.code, operation: takeOverPlace }, scanSubject: facts.scanSubject, takeOver: { lead, leaderTeamId, basketTeamId, restrictedToThem } }) !== null
  // owr-s5-6 (F2): another team's basket opens for the worker it was given to (by name, or taken with "Help: take it").
  // The check is nobody's team's: whoever checks and releases opens every team's basket at its quality step, as their home lists it (./home.ts
  // forCheck), and one that went on while its release waits; and who signed it reads what became of it. A restricted order stays with the people it was
  // given to.
  const atCheck = facts.place.operationId !== null && facts.route.find((operation) => operation.id === facts.place.operationId)?.workCentreKind === 'INSPECTION'
  const signed = facts.standingCheck !== null && (facts.standingCheck.release === null || (floor !== null && facts.standingCheck.inspectorWorkerId === floor.actorId))
  const checksIt = (atCheck || signed) && holds(actor, QUALITY_INSPECTIONS_RECORD) && holds(actor, QUALITY_GARMENTS_RELEASE)
  const restricted: BasketView['restricted'] = !floor ? null : order.floorRestricted && !facts.given && !(await leadsOf(caller, floor))(order.teams) ? 'RESTRICTED' : !isOwnTeam(basketTeamId, facts) && !lead && !facts.given && !checksIt ? 'OTHER_TEAM' : null
  const hidden = restricted === 'RESTRICTED'
  // owr-s5-15 (P/floor.js:53): the locked basket's one-tap ask — the site's active ASK_ACCESS type, and this person's ask that waits.
  const access: BasketView['access'] = !floor || !hidden ? null : await caller.withClient(async (db: Reader) => accessOf(db, floor, card.workOrder.siteId, facts.calls))

  // owr-s5-16 (look W-95; design core.js openStages): the departments "Add a step" may offer on this basket (./route-edits.ts
  // addableDepartments: what the site can do), for a reader who may change its route; none for anyone else.
  const addable = holds(actor, PRODUCTION_BASKETS_ROUTE) && restricted === null && header ? await caller.withClient((db: Reader) => addableDepartments(db, { siteId: card.workOrder.siteId, companyId: header.companyId, kinds: new Set<string>(facts.operations.map((operation) => operation.workCentreKind)) })) : []
  const notes = floor && !hidden ? (await myWorkMessages(caller, { workOrderId })).messages : []
  const designNote = notes.find((note) => DESIGN_CHANGED.test(note.text)) ?? null
  // The design of its own line (./pictures.ts), as the reader may see it.
  const cellId = facts.own.workOrderSizeId
  const picture = hidden ? null : ((await systemView(caller).withClient((db: Reader) => shownPictures(systemView(caller), db, [cellId], floor ? 'floor' : 'office'))).get(cellId) ?? null)
  // owr-s5-6 (F4): the floor's photos of this basket, a number only (./photo-count.ts); none on a restricted basket.
  const photos = hidden ? 0 : await systemView(caller).withClient((db: Reader) => basketPhotoCount(db, { bundleId, workOrderId, code: card.bundle.code }))

  const departmentOf = new Map([...facts.stepDepartment].map(([operationId, department]) => [operationId, department?.id ?? null]))
  const look = (operationId: string | null): DepartmentLook | null => (operationId ? (facts.stepDepartment.get(operationId) ?? null) : null)
  const nextId = nextOfPlace(facts.route, facts.place)
  const byId = new Map(facts.route.map((operation) => [operation.id, operation]))
  const placed = facts.place.operationId === null ? undefined : byId.get(facts.place.operationId)
  const here = hereOf(facts.route, facts.place, departmentOf, hereDepartmentOf(facts.here, placed ? { departmentId: departmentOf.get(placed.id) ?? null, workCentreKind: placed.workCentreKind } : null))
  const reports = [...facts.flow.standing.values()].filter((scan) => scan.bundleId === bundleId)
  const anyReport = reports.length > 0
  const label = card.bundle

  // The quality check: the required plain steps (ticks) and the steps proved by a photo (owb-fl-f1a: `[p]`, checklists/store
  // stepsOfOperation); a photo step is done only when the tick that stands for it carries its photo (checklists/rules stepMet).
  const standing = standingTicks(facts.ticks)
  // At the quality step a point counts for the person who ticked it (they sign it); at packing whoever ticked it.
  const answered = pointsTicked(facts.steps, facts.ticks, facts.way && floor ? floor.actorId : null)
  const met = (step: (typeof facts.steps)[number]): boolean => stepDone(step, standing, answered)
  const plainRequired = facts.steps.filter((step) => step.required && !step.photo)
  const photoSteps = facts.steps.filter((step) => step.photo === true)
  // owr-s5-43 step 5 (look W-85 (2); P/floor.js:72 `UI.dept === QC_DEPT ? qcCard(b)`, P/fplus.js:137 Passed at QC_DEPT only): the quality
  // check belongs to the QUALITY step — an INSPECTION step (factory-domain baskets/moves noQualityLeft's own mark). At Stitching a published
  // instruction's steps drew "Quality check 0 / 0" and the dock said "Passed". Another step answers no quality part — unless its own
  // REQUIRED steps hold its Done (the report's checklist hold, scans/hooks/checklist.ts, unchanged): then the part stays, so the phone can
  // tick what the Done waits for, with `atQuality` false (the dock says Done, never Passed; no send back).
  const atQuality = facts.place.operationId !== null && byId.get(facts.place.operationId)?.workCentreKind === 'INSPECTION'
  const holdsDone = facts.steps.some((step) => step.required)
  const quality: BasketView['quality'] =
    facts.place.operationId && facts.steps.length > 0 && (atQuality || holdsDone)
      ? {
          operationId: facts.place.operationId,
          atQuality,
          notOnIt: [...facts.notOnIt],
          ticks: { required: plainRequired.length, done: plainRequired.filter(met).length },
          photos: { required: photoSteps.length, done: photoSteps.filter(met).length },
          steps: facts.steps.map((step) => ({
            code: step.code,
            words: step.words,
            icon: step.icon,
            required: step.required,
            photo: step.photo === true,
            done: met(step),
            ticked: standing.has(step.code),
            points: (step.points ?? []).map((code) => ({ code, answer: answered.has(code) ? (answered.get(code) === null ? ('NOT_ON_IT' as const) : ('GOOD' as const)) : null })),
          })),
        }
      : null

  // The final check, for who may read inspections: how it is done at this step and what this reader may do, and the check that stands
  // with its release (./check-state).
  const check: BasketView['check'] =
    hidden || !holds(actor, QUALITY_INSPECTIONS_VIEW) || !facts.finalHeader || (facts.way === null && facts.standingCheck === null)
      ? null
      : {
          way: facts.way ? { way: facts.way.way, why: facts.way.way === 'PAGE' ? facts.way.why : null } : null,
          rights: facts.way && !facts.standingCheck ? await checkRightsOf(caller, facts.finalHeader, { bundleId: facts.own.id, workOrderSizeId: facts.own.workOrderSizeId, garments: facts.garments, here: facts.way.way === 'TILES' }) : null,
          standing: facts.standingCheck ? await checkStandingOf(caller, facts.finalHeader, facts.own, facts.standingCheck) : null,
        }

  const stands = facts.place.operationId
  // "Take it here" past a Quality step that nobody did: not offered, and said why (./moves.ts). The team leader may still move it.
  const notForHere =
    floor !== null && !hidden && here.takeHereOperationId !== null && !holds(actor, PRODUCTION_BASKETS_ROUTE) && isPastQuality(facts.route, here.takeHereOperationId) && !isPastQuality(facts.route, stands) && (await caller.withClient((client) => uncheckedOf(client, workOrderId))).has(bundleId)
  const stood: BasketView['inspection'] = notForHere
    ? 'NOT_CHECKED'
    : hidden || stands === null || !facts.finalHeader || (facts.way === null && byId.get(stands)?.workCentreKind !== 'PACKING')
      ? null
      : await caller.withClient((client) => inspectionStateOf(client, { workOrder: facts.finalHeader!, bundleId, route: facts.route, operationId: stands, way: facts.way }))
  // Who signs it here has the points and "Passed and release" on this page: that is the way, and nothing is refused to them.
  const inspection = stood === 'SIGN' && check?.rights?.mayPass ? null : stood

  const waiting = facts.timing === null || facts.timing.state === 'NOT_STARTED' || facts.timing.state === 'REPORTED'
  const work: BasketView['work'] = { state: waiting ? 'WAITING' : facts.timing!.state === 'PAUSED' ? 'PAUSED' : 'WORKING', mine: facts.timing?.mine ?? false }
  // `open` reads the CARD's refusal, never the answer's below: a held work order still opens nothing (every command refuses as before)
  // — owr-s5-c15-fold: but one whose every hold is passed for this basket opens it (the card's WORK_ORDER_NOT_OPEN is the ON_HOLD).
  const cardOpen = card.refusal === null || (card.refusal.code === 'WORK_ORDER_NOT_OPEN' && card.workOrder.status === 'ON_HOLD' && basketHolds.workOrderPassed)
  const open = cardOpen && hold === null && facts.place.operationId !== null && restricted === null
  // owr-s5-c15-fold: the passes given for this basket here, and the codes this reader may pass now (the read's scope: the work order's).
  const passScope = header ? { companyId: header.companyId, siteId: header.siteId } : null
  const standingOpen = [...basketHolds.open, ...(firstPieceHeld ? [{ kind: 'FIRST_PIECE' as const, recordId: card.firstPiece?.check?.id ?? null, words: firstPieceHeld.message ?? '' }] : [])]
  const passes: BasketView['passes'] = {
    given: [...basketHolds.covering, ...firstPieceNow.covering].map((pass) => ({ code: CODE_OF_KIND[pass.kind], reason: pass.reason, at: toUtcIso(pass.givenAt) })),
    may: restricted !== null || passScope === null ? [] : [...new Set(standingOpen.filter((stop) => passable(stop) && mayPassKind(context, stop.kind, passScope)).map((stop) => CODE_OF_KIND[stop.kind as keyof typeof CODE_OF_KIND]))],
  }
  // owr-s5-43 step 1 (look F5; P/floor.js:14 fState → fHold, P/fsteps.js:128): a basket whose work order is ON HOLD answers as a basket —
  // its head, chips (`basket.onHold`: the "On hold" chip in the place of the state) and the hold's words (`hold`, holdOnScan's) — not as
  // the card's refusal WORK_ORDER_NOT_OPEN (the page drew one red card and nothing of the basket). Its acts stay held: `open` above is
  // false (the card refused and `hold` stands), so `can.start`, `can.takeOver`, `can.done`, `can.moveForward` and `can.moveBack` are
  // false; the commands (the terminal's START, the scans' REPORT, the moves) refuse exactly as today. Any other card refusal (a closed or
  // cancelled work order, an old ticket) stays the answer's refusal.
  const heldOrder = card.workOrder.status === 'ON_HOLD'
  // owr-s5-c15-fold (C12, C13): a work order ON HOLD whose every hold is passed for this basket opens it (its acts declare the passes).
  const passedOrder = heldOrder && basketHolds.workOrderPassed && hold === null
  const refusal = card.refusal?.code === 'WORK_ORDER_NOT_OPEN' && heldOrder && (hold !== null || passedOrder) ? null : card.refusal
  const canScan = floor !== null && holds(actor, PRODUCTION_SCAN)
  // owr-s5-24 step 9 (a) (look W-93; the lead's pick A): `can.start` says what the START will do. The START (terminal/timing.ts) judges
  // the step on factory-domain standingForStart over the same reads (the work order's operations, the bundle's standing reports, its hand
  // moves): a report it still counts at the step the basket is at refuses the START (ALREADY_REPORTED) — after "Moved by mistake",
  // "Other" or a REDO's Undo; a "Work again" move takes it out (the Owner, 2026-11-30). The rule is the domain's, called here unchanged.
  const startStanding = facts.place.operationId !== null ? standingForStart(facts.operations, facts.flow.standing, bundleId, facts.moves) : null
  const reportedForStart = facts.place.operationId !== null && startStanding !== null && startStanding.has(standingKey(bundleId, facts.place.operationId))
  const answer = facts.calls.find((row) => row.status === 'SOLVED' && floorGroupOf(row.typeCode) === 'ASK' && (row.resolutionNote ?? '').trim() !== '' && row.solvedAt !== null) ?? null

  // The newest move that counts, when it is Quality's "Not good" with its words; a later move on, or the quality step again, ends it.
  // What the customer and the office wrote, on the page of a garment made to one person's measures: the wish stays, their name goes, and it is said.
  let nameLeft = false
  const said = (text: string) => {
    const out = person?.name ? withoutName(text, person.name) : { text, left: false }
    nameLeft ||= out.left
    return out
  }
  const back = hidden ? null : sentBackOf(facts.moves, atQuality)
  const sentBack: BasketView['sentBack'] = back && { ...back, note: back.note === null ? null : said(back.note).text }
  const wishes = hidden
    ? []
    : ownFacts.map((fact) => {
        // A value chosen from a list, a number or a day is nobody's name.
        if (fact.kind !== 'TEXT') return fact
        const { text, left } = said(fact.value)
        return left ? { ...fact, value: text, nameLeftOut: true } : fact
      })
  const changed = designNote ? { words: said(designWordsOf(designNote.text)).text, at: designNote.at, seen: false } : null
  const mend = (text: string | null | undefined) => (hidden || !text ? null : said(text).text)
  // Who may not open the basket reads nothing of the repair, its number neither.
  const mended = repair && !hidden ? { number: repair.number, problem: mend(repair.problem), /* What a fitting found are measures of a body: they stand on the alteration sheet only. */ workWanted: altered ? null : mend(repair.workWanted) } : null
  const written = notes.map((note) => ({ at: note.at, words: said(note.text).text, fileIds: [] }))
  const answerWords = answer ? said(answer.resolutionNote!.trim()).text : ''
  // Pattern and Cutting read the measures of the basket in their hands here; everybody else on the paper.
  const { stop } = floor && toMeasure && !hidden && holds(actor, 'floor.work') ? await measuresHere(caller, floor, { bundleId, workOrderId, workOrderSizeId: facts.own.workOrderSizeId, toMeasure: true }) : { stop: 'ON_PAPER' as const }
  const measures = stop === null ? ('OPEN' as const) : stop === 'NOT_STARTED' ? ('START_FIRST' as const) : null
  const newCount = hidden ? { waits: null, refused: false } : await newCountOf(caller, facts, floor?.actorId ?? null, floor !== null && holds(actor, FLOOR_LEAD))

  return {
    scanned: query.via === 'scan',
    refusal,
    basket: {
      id: bundleId,
      code: card.bundle.code,
      quantity: card.bundle.quantity,
      atStep: facts.atStep,
      smallParts,
      workOrderId,
      // Need to know: a closed basket says its code, its size and its place, never what it is or whose (the page draws the lock).
      workOrderNumber: hidden ? '' : card.workOrder.number,
      salesOrderId: order.salesOrderId,
      salesOrderNumber: hidden ? null : order.salesOrderNumber,
      customerCode: hidden || person?.privateCustomer ? '' : (order.customerCode ?? ''),
      due: facts.header?.dueDate ? facts.header.dueDate.toISOString().slice(0, 10) : null,
      // The cell's size and colour; the label says what the basket is (owb-fl-lm8: the product's name and the part it carries,
      // as every basket row says it); owb-fl-lm11 (look row 4): the leather what it is made of — the cell's colourway's name, as the
      // order page says a line's Material (null: it names nothing, the phone's open "Not decided yet").
      words: { size: label.size, toMeasure: toMeasure !== null, ...(hidden ? { colour: '', label: '', leather: null } : { colour: label.colourwayName, label: facts.label, leather: basketMaterialOf(label.colourwayName) }) },
      team: team ? { id: team.id, name: team.name, picture: { kind: team.picture.kind, icon: team.picture.icon, colour: team.picture.colour } } : null,
      rush: card.workOrder.rush,
      worker: facts.holderId && holderName && !hidden ? { name: holderName, mine: floor !== null && facts.holderId === floor.actorId } : null,
      // owb-fl-lm13 (look row 4): the line's own columns (the customer's facts and words); none on a restricted basket.
      ownColumns: wishes,
      toMeasure: hidden || !toMeasure ? null : { ...toMeasure, measures, nameLeftOut: nameLeft },
      // owr-s5-6 (F5): the order is restricted on the floor — the head's "Restricted" chip for a reader who may see it.
      restricted: order.floorRestricted,
      repair: mended,
      // owr-s5-6 (F4): the "Photos n" chip (shown when above 0).
      photos,
      // owr-s5-43 step 1 (F5): its work order is on hold — the head's ONE "On hold" chip in the place of the state (the rows' `onHold`).
      onHold: heldOrder,
    },
    picture,
    route: {
      own: ownRoute(facts.edits),
      addable,
      steps: stepStates(facts.route, facts.place).map((step) => {
        const operation = byId.get(step.operationId)!
        return { operationId: step.operationId, seq: operation.seq, name: operation.name, department: look(step.operationId), state: step.state, added: step.added }
      }),
    },
    place: { operationId: facts.place.operationId, how: facts.place.how, waitingFirst: facts.own.madeAtPrint && facts.place.how === 'SCANS' && !anyReport && effectiveMoves(facts.moves).length === 0 },
    work,
    here: notForHere ? { ...here, takeHereOperationId: null } : here,
    hold,
    // owr-s5-14 (look/S5.md W-82): the note's words without its "The design changed:" prefix (the yellow note's title says it).
    changedDesign: changed,
    flags: {
      first: facts.first,
      late: facts.late ? { days: facts.late.days, reason: facts.late.reason } : null,
      problem: await withHeard(caller, callOf(facts.calls, 'PROBLEM', now, floor?.deviceId ?? null)),
      ask: await withHeard(caller, askOf(facts.calls, now, floor?.deviceId ?? null)),
      answer: answer ? { callId: answer.id, words: answerWords, at: toUtcIso(answer.solvedAt!), pictures: hidden ? [] : await answerPicturesOf(caller, answer.id, card.workOrder.siteId) } : null,
    },
    restricted,
    access,
    quality,
    check,
    inspection,
    helpsTeam: facts.helpTeam !== null && facts.helpTeam === basketTeamId,
    sentBack,
    countWaits: newCount.waits,
    countRefused: newCount.refused,
    passes, // owr-s5-c15-fold
    next: { operationId: nextId, department: look(nextId) },
    notes: written,
    history: historyOf({
      reports: facts.scans.filter((scan) => scan.kind !== 'UNDO' && !voidedIds(facts.scans).has(scan.id)),
      moves: facts.moves,
      edits: facts.edits,
      helps: facts.helps,
      departmentNo: (operationId) => look(operationId)?.number ?? null,
      viewerWorkerId: floor && facts.scanSubject === 'WORKER' ? floor.actorId : null,
    }),
    designPageHref: floor && !hidden ? DESIGN_PAGE : null,
    can: {
      start: canScan && open && work.state !== 'WORKING' && (here.departmentId === null || here.sameDepartment) && !reportedForStart,
      // owr-s5-41: Start on another worker's PAUSED basket takes it over — for the team leader of its team, where Start would stand.
      // owr-s5-pr2a (C20): for any team leader of the site, on PAUSED or RUNNING work (its warnings: the floor's "Do it anyway" window).
      takeOver: canScan && open && (here.departmentId === null || here.sameDepartment) && !reportedForStart && mayTakeOver,
      done: canScan && open,
      // owr-s5-f4 (look18 N5; P floor.js:50-53 `felse`): another team's basket that stands in ANOTHER department is the card "This basket
      // is in another department" with Take it here (P `bring`; the move itself was never the team's); here, "Help: take it" as before.
      moveForward: holds(actor, PRODUCTION_BASKETS_MOVE) && hold === null && facts.place.operationId !== null && (restricted === null || (restricted === 'OTHER_TEAM' && here.departmentId !== null && !here.sameDepartment)),
      // owr-s5-ov-c4 (C41; P floor.js:69, fplus.js:126): the quality inspector (moves baskets, records the inspections) sends back from a
      // quality step — the quality card's "Not good: send back" (it sends REDO: moves.ts takes it as the inspector's send back).
      moveBack: (holds(actor, PRODUCTION_BASKETS_ROUTE) || (atQuality && holds(actor, QUALITY_INSPECTIONS_RECORD))) && hold === null && restricted === null && stepStates(facts.route, facts.place).some((step) => step.state === 'DONE'),
      route: holds(actor, PRODUCTION_BASKETS_ROUTE) && restricted === null,
      give: floor !== null && lead && !hidden,
      flag: floor !== null && lead && !hidden,
      late: floor !== null && lead && !hidden,
      // owr-a-ns5 (no-stops S5; BLOCKS C33): "No photo possible" on a photo step — the team leader's reason and own PIN, online
      // (checklists/tick.ts: production.scan.override at the work order's company and site, the same check as its signer).
      noPhoto: canScan && open && header !== null && can(actor, PRODUCTION_SCAN_OVERRIDE, { companyId: header.companyId, siteId: header.siteId }),
    },
  }
}

// ---- helpers the home and fl2 share ---------------------------------------------------------------------------------------------

/** One basket's route and place from rows already read (the home reads many baskets at once). */
export function routeAndPlace(operations: readonly OperationRow[], standing: ReadonlyMap<string, { readonly serverTime: Date }>, bundleId: string, moves: readonly MoveRow[], edits: readonly EditRow[]): { readonly route: (OperationRow & RouteMarks)[]; readonly place: BasketPlace } {
  const route = basketRoute(operations, edits)
  return { route, place: basketPlace(route as readonly ScanOperation[], standing, bundleId, moves) }
}

