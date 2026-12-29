import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate, businessDayStart, toUtcIso } from '@nexus/factory-domain/core/time'
import { floorGroupOf, minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import { sentBackOf } from '@nexus/factory-domain/production/baskets/place'
import { hereDepartmentOf, nextOfPlace, type DepartmentLook } from '@nexus/factory-domain/production/baskets/steps'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { SCAN_KINDS, standingScans, type ScanFact } from '@nexus/factory-domain/production/scans/rules'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD, QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { garmentsAt } from '@nexus/factory-domain/production/baskets/garments'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { checkedBasketOf, passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { openStretchOf, stretchesOf } from '@nexus/factory-domain/production/terminal/rules'
import { bundleFlowsOf, withParts } from '../bundles/flow'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { standingChecksOf, type StandingCheck } from '../../quality/final/basket-check'
import { needSecondPerson, ownReleases } from './check-list-store'
import { floorOf, systemView } from '../scans/access'
import { workStationOf, SCAN_COLUMNS, siteTimeZone, workerNames, type Reader } from '../scans/store'
import { customerCodesOf } from '../dispatch/world'
import { scanSubjectFor } from '../settings/subject'
import { readBundlesRows, readMembers } from '../terminal/store'
import { stateView, subjectOf } from '../terminal/timing'
import { rowGives, rowOpens } from '@nexus/factory-domain/production/dispatch/hand'
import { giveDays, givesToday } from '../dispatch/gives'
import type { ForYouCallView, HomeView } from './contract'
import { helpedTeamOf, isOwnTeam } from './helped-team'
import { leadsOf } from './need-to-know'
import { basketPicturesOf, pictureViews } from './pictures'
import { routeAndPlace } from './read'
import { fittedProfilesOf, measuredPersonsOf, toMeasureOf } from './to-measure'
import { basketScopesOf, basketTeamOf, basketWordsFor, departmentLooks, designChangedOf, designNotesOf, designWordsOf, hereOfDevice, operationsOf, readCalls, readEdits, readFirstFlags, readLate, readMoves, stepDepartmentsOf, teamOfWorker, type CallRow, teamLook } from './store'

/**
 * GET /production/baskets/home (owb- order workflow, S5 fl1; LF _owb-fl-common.md § 3 "fl1"; design "the basket on a phone",
 * the worker's home): the phone's department (its pick, settle 2; a tablet: its station's kind's), then
 *
 *   For you         what concerns this person now, newest first: the "design changed" note of a work order in hand, the
 *                   answer to their ask and the problem they told that was solved (the last day, raised by this person or this
 *                   device), and for the team leader (floor.lead) every open problem and ask of the site. Whether it was seen
 *                   stays on the device (settle 12: no read record of a worker). owr-s5-14: "design changed" for every basket of
 *                   this department whose work order has the note (not only a basket given to the person), its words without
 *                   the prefix; an answered ask with or without words; each call's line carries its call (`call`: code, state,
 *                   minutes) — the phone says the reason's words, never the code
 *   In this department   the open baskets whose place (factory-domain baskets/place, their own route) is a step of this
 *                   department
 *   Coming next     the open baskets whose NEXT step is of this department
 *   Given to you    S5 N25 (G1): the baskets the team leader gave this worker TODAY (by name, or the whole step it stands at), at any
 *                   department, until it is ready to ship or taken back; each list puts them first, each row says `givenToYou`
 *
 * The open baskets of the site's released, in-progress and held (owr-s5-6: with "On hold") work orders, read in the floor's own scope (row-level security: its
 * site only); a basket of a restricted order (need to know) shows only to the team leader and to the people given it. The
 * customer's CODE and the picture come through the tenant's system view after these checks, as the basket read's. No name.
 * owr-s5-43 step 2 (look F2 (1); NEED TO KNOW; P/floor.js:11 hereList → core.js:425 maySeeBasket → teams.js:46 teamSees): a worker's lists
 * hold only what their basket read opens — another team's basket (the basket read's OTHER_TEAM: the reader's team today and the
 * basket's team, store basketTeamOf, differ) is left out unless it was given to them by name ("Help: take it"); it is reached by its
 * card or a scan (the one card + "Help: take it", unchanged). A worker in no team, a basket with no team, the team leader: as before.
 * `otherTeam` is the one thing the home says of them: HOW MANY of them wait in this department for hands (nobody works on them, nobody was
 * given them today, not on hold, not of a restricted order). A number only: no basket, no order, no customer, no team. The worker scans the
 * card of the basket they see, and "Help: take it" stands on it. Whoever checks and releases sees the baskets that wait for their check
 * whose ever team made them: picture and code, as the basket's own read shows them. `onlyNamed`: how many baskets of a restricted order
 * stand here, for who may not open them; a number only.
 *
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, row 1): each row also says what the basket is (`label`, `pieces`: the product's
 * name, its pieces when not one garment), who holds it now (`worker`: a name only where the site names workers — scanSubject
 * WORKER, as the Board's floor door — and `mine` for the reader's own) and whether its design changed lately (`flags.newDesign`:
 * a "The design changed: …" note for the floor of its work order, not older than a tablet shows a note; seen or not stays on
 * the device). Rows and For-you lines carry the basket's picture (./pictures.ts: the design of its own line, shared with this site): ONE address
 * per file, for at most HOME_LIMITS.pictures files.
 */

// owr-s5-6 (F5; P/floor.js hereList + fState → fHold): a held work order's baskets stay in the lists with ONE "On hold" chip (they still
// cannot be worked: the basket's `hold` and `can.start`).
const OPEN_WORK_ORDERS = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
const IN_CALLS = ['SENT', 'SEEN', 'ON_THE_WAY'] as const
const DAY_MS = 24 * 60 * 60 * 1000
/** The most work orders, rows per list and For-you lines one home reads. */
export const HOME_LIMITS = Object.freeze({ workOrders: 200, rows: 100, forYou: 30, pictures: 60 })

type Row = HomeView['here'][number]
type Item = HomeView['forYou'][number]

/**
 * owr-s5-14 (look/S5.md W-83, W-19, W-118): a For-you line's help call — its code (the phone says the reason's words), its state and
 * minutes (the leader answers on the line). No person here (`by` null): the worker's home names nobody.
 */
export const forYouCallOf = (call: Pick<CallRow, 'id' | 'typeCode' | 'status' | 'sentAt' | 'escalatedAt' | 'workerId'>, now: Date): ForYouCallView => ({
  callId: call.id,
  typeCode: call.typeCode,
  state: call.status,
  minutes: minutesOpen(call.sentAt, now),
  escalated: call.escalatedAt !== null,
  named: call.workerId !== null,
  by: null,
})

export async function basketHome(caller: CommandCaller): Promise<HomeView> {
  const context: FloorContext = floorOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, PRODUCTION_SCAN)) throw new ForbiddenError('The baskets are read on a floor device signed in to scan.', 'I cesti si leggono da un dispositivo di reparto, dopo l’accesso.')
  const lead = holds(actor, 'floor.lead')
  const leads = await leadsOf(caller, context)
  const checksReader = holds(actor, QUALITY_INSPECTIONS_VIEW)
  const mayCheck = checksReader && holds(actor, QUALITY_INSPECTIONS_RECORD) && holds(actor, QUALITY_GARMENTS_RELEASE)
  const now = serverClock.now()
  const days = await giveDays(caller, context.siteId, now)

  const read = await caller.withClient(async (db: Reader) => {
    const departments = await departmentLooks(db)
    const here = await hereOfDevice(db, context.deviceId, departments)
    const department = departments.find((entry) => entry.id === here.departmentId) ?? null
    const workOrders = await db.workOrder.findMany({ where: { siteId: context.siteId, status: { in: [...OPEN_WORK_ORDERS] } }, select: { id: true, status: true, kind: true }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: HOME_LIMITS.workOrders })
    const workOrderIds = workOrders.map((row) => row.id)
    const held = new Set(workOrders.filter((row) => row.status === 'ON_HOLD').map((row) => row.id))
    const repairs = new Set(workOrders.filter((row) => row.kind === 'REPAIR').map((row) => row.id))
    const bundles = workOrderIds.length === 0 ? [] : await db.bundle.findMany({ where: { workOrderId: { in: workOrderIds }, status: 'ACTIVE' }, select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, parentBundleId: true, quantity: true, part: true, workOrderSize: { select: { size: true } } } })
    const bundleIds = bundles.map((row) => row.id)
    const operations = await operationsOf(db, workOrderIds)
    const stepDepartment = await stepDepartmentsOf(db, workOrderIds, [...operations.values()].flat(), departments)
    const scans = bundleIds.length === 0 ? [] : ((await db.operationScan.findMany({ where: { bundleId: { in: bundleIds }, kind: { in: [...SCAN_KINDS] } }, select: SCAN_COLUMNS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[])
    const scansOf = new Map<string, ScanFact[]>()
    for (const scan of scans) scansOf.set(scan.bundleId, [...(scansOf.get(scan.bundleId) ?? []), scan])
    const own = standingScans(scans)
    const flowOf = await bundleFlowsOf(db, bundles, operations, own)
    const standing = withParts(own, bundles, flowOf)
    const moves = await readMoves(db, bundleIds)
    const edits = await readEdits(db, bundleIds)
    const first = await readFirstFlags(db, bundleIds)
    const late = await readLate(db, workOrderIds)
    const openCalls = bundleIds.length === 0 ? [] : await readCalls(db, { bundleId: { in: bundleIds }, status: { in: [...IN_CALLS] } }, 500)
    const since = new Date(now.getTime() - DAY_MS)
    const siteCalls = await readCalls(db, { siteId: context.siteId, bundleId: { not: null }, OR: [{ status: { in: [...IN_CALLS] } }, { solvedAt: { gte: since } }] }, 200)
    // S5 N25 (G1): what was given to this worker TODAY (dispatch/gives.ts; a give of another day opens nothing and is on no list).
    const today = await givesToday(db, context.siteId, days)
    const gives = today.filter((row) => row.workerId === context.actorId)
    const stationId = await workStationOf(db, context.deviceId)
    const scanSubject = await scanSubjectFor(db, context.siteId)
    // owr-s5-43 step 2: the reader's team today, as the basket read reads it (./read.ts: a site that names workers; the team leader sees
    // every team's basket, so theirs is not read).
    const workerTeam = !lead && scanSubject === 'WORKER' ? await teamOfWorker(db, context.actorId, new Date(`${businessDate(now, await siteTimeZone(db, context.siteId))}T00:00:00.000Z`)) : null
    const helpTeam = workerTeam === null ? null : await helpedTeamOf(db, context, businessDate(now, await siteTimeZone(db, context.siteId)))
    // The final checks, for who reads them: the check that stands for each basket, and why its release waits for a second person.
    const checks = checksReader ? await standingChecksOf(db, bundles.map((row) => checkedBasketOf(row.id, basketRoute(operations.get(row.workOrderId) ?? [], edits.get(row.id) ?? []), moves.get(row.id) ?? []))) : new Map<string, StandingCheck>()
    const secondPerson = await needSecondPerson(db, context.tenantId, bundles.flatMap((row) => { const check = checks.get(row.id); return check && !check.release ? [{ bundleId: row.id, workOrderSizeId: row.workOrderSizeId, workOrderId: row.workOrderId, overridden: check.overrideReason !== null }] : [] }))
    const siteZone = await siteTimeZone(db, context.siteId)
    const released = checksReader ? await ownReleases(db, { workerId: context.actorId, userId: null }, businessDayStart(businessDate(now, siteZone), siteZone)) : []
    return { checks, secondPerson, released, department, standsAt: here, bundles, operations, stepDepartment, scansOf, standing, flowOf, moves, edits, first, late, openCalls, siteCalls, gives, today, stationId, scanSubject, held, repairs, workerTeam, helpTeam }
  })

  // Each open basket's place and next step on its own route.
  const placed = read.bundles.flatMap((bundle) => {
    const operations = read.operations.get(bundle.workOrderId) ?? []
    const { route, place } = routeAndPlace(operations, read.standing, bundle.id, read.moves.get(bundle.id) ?? [], read.edits.get(bundle.id) ?? [])
    if (place.operationId === null) return []
    const nextId = nextOfPlace(route, place)
    // Is a step in the department this device stands in? (At a quality station every quality step is: baskets/steps hereDepartmentOf.)
    const isHere = (operationId: string): boolean => {
      const step = { departmentId: read.stepDepartment.get(operationId)?.id ?? null, workCentreKind: route.find((entry) => entry.id === operationId)?.workCentreKind ?? '' }
      const hereId = hereDepartmentOf(read.standsAt, step)
      return hereId !== null && step.departmentId === hereId
    }
    const here = { bundleId: bundle.id, workOrderId: bundle.workOrderId, operationId: place.operationId }
    const atCheck = route.find((entry) => entry.id === place.operationId)?.workCentreKind === 'INSPECTION'
    // The garments that are left at its step, as its own page counts them (factory-domain garmentsAt): a bad one counted before is none here.
    const garments = garmentsAt(bundle, route, place.operationId, read.flowOf.get(bundle.id)!)
    return [{ bundle, garments, operationId: place.operationId, sentBack: sentBackOf(read.moves.get(bundle.id) ?? [], atCheck) !== null, passHere: passStepOf(route)?.id === place.operationId, given: read.gives.some((row) => rowGives(row, here)), opened: read.gives.some((row) => rowOpens(row, here)), list: isHere(place.operationId) ? ('here' as const) : nextId && isHere(nextId) ? ('comingNext' as const) : null }]
  })
  // S5 N25 (G1): a basket given to the worker today is listed wherever it stands ("Given to you"), not only in this department.
  // One whose signed check waits for its release is listed for who checks, wherever it stands.
  const waitsRelease = (bundleId: string) => read.checks.get(bundleId)?.release === null
  const listed = placed.filter((entry) => entry.list !== null || entry.given || waitsRelease(entry.bundle.id))
  // The basket read's rule (./read.ts `given`): a give of today opens it all day, also after its step is done.
  const opened = new Set(placed.filter((entry) => entry.opened).map((entry) => entry.bundle.id))

  // What the floor role may not read: the customer's code, the restriction, the pictures — through the system view.
  const system = systemView(caller)
  // owr-s5-43 step 2 (NEED TO KNOW): every listed basket's restriction and team, with no picture limit (store basketScopesOf).
  const scopes = await system.withClient((db: Reader) => basketScopesOf(db, listed.map((entry) => entry.bundle)))
  const restrictedOf = (bundle: { readonly id: string; readonly workOrderId: string }): boolean => scopes.get(bundle.id)?.restricted ?? false
  // The basket read's OTHER_TEAM (./read.ts), for a basket this read listed: the reader's team and the basket's team differ.
  const otherTeam = (bundle: { readonly id: string }): boolean => {
    const scope = scopes.get(bundle.id)
    const team = scope ? basketTeamOf(scope.teams, bundle.id) : null
    return !isOwnTeam(team, read)
  }
  const hiddenFrom = (bundle: { readonly id: string; readonly workOrderId: string }) => !opened.has(bundle.id) && (restrictedOf(bundle) ? !leads(scopes.get(bundle.id)?.teams ?? []) : !lead && otherTeam(bundle))
  // The check is nobody's team's: whoever checks and releases here sees every basket that waits for them, whose ever team made it (and
  // the basket read opens it: ./read.ts checksIt). One of a restricted order stays with the people it was given to.
  const forCheck = new Set(mayCheck ? listed.filter((entry) => !restrictedOf(entry.bundle) && ((entry.passHere && entry.list === 'here') || waitsRelease(entry.bundle.id))).map((entry) => entry.bundle.id) : [])
  const sees = (bundle: { readonly id: string; readonly workOrderId: string }) => !hiddenFrom(bundle) || forCheck.has(bundle.id)
  const shown = listed.filter((entry) => sees(entry.bundle))

  // The baskets of another team at this department that this worker could take now ("Help: take it", ./help-take.ts and its refusals).
  const takenByName = (entry: (typeof listed)[number]) => read.today.some((row) => row.workerId !== context.actorId && row.workOrderOperationId === entry.operationId && row.bundleIds.includes(entry.bundle.id))
  const others = holds(actor, 'floor.work') ? listed.filter((entry) => entry.list === 'here' && !sees(entry.bundle) && !restrictedOf(entry.bundle) && !read.held.has(entry.bundle.workOrderId) && !takenByName(entry)) : []

  // Baskets that stand here and that only the people they were given to may open: the home says how many, so that nobody reads "none here".
  const onlyNamed = listed.filter((entry) => entry.list === 'here' && hiddenFrom(entry.bundle) && restrictedOf(entry.bundle)).length

  // The work state of each shown basket at its step, in the viewer's words, and who holds it now (the open stretch there).
  const timing = await caller.withClient(async (db: Reader) => {
    const placed = [...shown, ...others]
    const rows = await readBundlesRows(db, placed.map((entry) => entry.bundle.id))
    const members = await readMembers(db, rows.map((row) => row.id))
    const subject = subjectOf({ context, stationId: read.stationId, scanSubject: read.scanSubject })
    return new Map(
      placed.map((entry) => {
        const at = rows.filter((row) => row.bundleId === entry.bundle.id && row.workOrderOperationId === entry.operationId)
        const view = stateView(at, subject, members)
        const state = view.state === 'RUNNING' ? ('WORKING' as const) : view.state === 'PAUSED' ? ('PAUSED' as const) : ('WAITING' as const)
        return [entry.bundle.id, { state, workerId: state === 'WAITING' ? null : (openStretchOf(stretchesOf(at))?.workerId ?? null) }]
      }),
    )
  })
  // owb-fl-lm8: what each shown basket is (the product's name, its pieces) and the names of who holds them (only where the site names
  // workers); whether a design changed lately, through the system view (the floor role reads no thread). owr-s5-2 step 5b: the words
  // through the system view too, so a molded part's profile mark counts (the floor role reads no profile); the baskets are the ones
  // this floor read reached.
  const words = await system.withClient((db: Reader) => basketWordsFor(db, shown.map((entry) => ({ ...entry.bundle, quantity: entry.garments })), { profiles: true }))
  const named = read.scanSubject === 'WORKER' ? await system.withClient((db: Reader) => workerNames(db, [...timing.values()].map((one) => one.workerId))) : new Map<string, string>()
  const changed = await system.withClient((db: Reader) => designChangedOf(db, shown.map((entry) => entry.bundle.workOrderId), now))

  const look = (operationId: string): DepartmentLook | null => read.stepDepartment.get(operationId) ?? null
  const problemOn = new Set(read.openCalls.filter((call) => floorGroupOf(call.typeCode) === 'PROBLEM').map((call) => call.bundleId))
  const lateOn = (bundle: { readonly id: string; readonly workOrderId: string }) => read.late.some((warning) => warning.workOrderId === bundle.workOrderId && (warning.bundleId === null || warning.bundleId === bundle.id))
  const workerOf = (bundleId: string): Row['worker'] => {
    const workerId = timing.get(bundleId)?.workerId ?? null
    const name = workerId ? (named.get(workerId) ?? null) : null
    return workerId && name ? { name, mine: workerId === context.actorId } : null
  }

  // ---- For you ----
  const bundleOf = new Map(read.bundles.map((bundle) => [bundle.id, bundle]))
  const codeOf = (bundleId: string) => bundleOf.get(bundleId)?.code ?? null
  const items: Omit<Item, 'picture'>[] = []
  // News of a call go to who called; on a tablet that everybody uses the next person reads them only where no call names anybody.
  const mine = (call: (typeof read.siteCalls)[number]) => (call.workerId !== null ? call.workerId === context.actorId : call.deviceId === context.deviceId)
  for (const call of read.siteCalls) {
    if (!call.bundleId) continue
    const group = floorGroupOf(call.typeCode)
    const code = codeOf(call.bundleId)
    if (call.status === 'SOLVED' && call.solvedAt && mine(call)) {
      // owr-s5-14 (walk 19; P/fplus.js:245 faskDone → news 'answer'): an answered ask is news with or without words — the team
      // leader's "Answered" writes none; the designer's "Done — tell the worker" writes them (the line then says them).
      if (group === 'ASK') items.push({ kind: 'ANSWER', bundleId: call.bundleId, code, words: (call.resolutionNote ?? '').trim(), at: toUtcIso(call.solvedAt), call: forYouCallOf(call, now) })
      // owr-s5-14 (W-83, W-118): the words are the phone's (the reason's in its language, from `call.typeCode`), never the code.
      else if (group === 'PROBLEM') items.push({ kind: 'SOLVED', bundleId: call.bundleId, code, words: '', at: toUtcIso(call.solvedAt), call: forYouCallOf(call, now) })
    }
    if (lead && (IN_CALLS as readonly string[]).includes(call.status) && group !== null) items.push({ kind: group, bundleId: call.bundleId, code, words: '', at: toUtcIso(call.sentAt), call: forYouCallOf(call, now) })
  }
  // owr-s5-14 (look/S5.md W-82; P/fplus.js fnewsList `chg`: `b.stage === UI.dept && chgOpen(b) && maySeeBasket(b)`): "The design
  // changed" for EVERY basket of this department whose work order has the note (it read only the notes of the person's own work, so
  // only a basket given to them), its words without the prefix. Through the system view (the floor role reads no thread).
  const inDepartment = shown.filter((entry) => entry.list === 'here' && !hiddenFrom(entry.bundle))
  if (inDepartment.length > 0) {
    const notes = await system.withClient((db: Reader) => designNotesOf(db, inDepartment.map((entry) => entry.bundle.workOrderId), now))
    for (const entry of inDepartment) {
      const note = notes.get(entry.bundle.workOrderId)
      // owr-s5-19 step 12 (W-82 (1); P/fplus.js:89 chgOpen): the note's id, so the phone hides the line once "Got it" was tapped there.
      if (note) items.push({ kind: 'CHANGED_DESIGN', bundleId: entry.bundle.id, code: entry.bundle.code, words: designWordsOf(note.text), at: toUtcIso(note.at), call: null, noteId: note.id })
    }
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  const forYou = items.slice(0, HOME_LIMITS.forYou)

  // The pictures (./pictures.ts), at most HOME_LIMITS.pictures files: the rows' first, then the news'. A basket this person may not open shows none.
  const told = forYou.flatMap((item) => { const bundle = item.bundleId ? bundleOf.get(item.bundleId) : undefined; return bundle && sees(bundle) ? [bundle] : [] })
  const toldScopes = await system.withClient((db: Reader) => basketScopesOf(db, told.filter((bundle) => !scopes.has(bundle.id))))
  const drawn = [...shown.map((entry) => entry.bundle), ...told.filter((bundle) => opened.has(bundle.id) || !toldScopes.get(bundle.id)?.restricted || leads(toldScopes.get(bundle.id)?.teams ?? []))]
  const pictures = await pictureViews(system, await system.withClient((db: Reader) => basketPicturesOf(db, drawn.map((bundle) => bundle.workOrderSizeId), 'floor')), { limit: HOME_LIMITS.pictures })
  const mayShow = new Set(drawn.map((bundle) => bundle.id))
  const pictureOf = (bundle: { readonly id: string; readonly workOrderSizeId: string } | undefined): Row['picture'] => (bundle && mayShow.has(bundle.id) ? (pictures.get(bundle.workOrderSizeId) ?? null) : null)
  const toMeasure = await system.withClient((db: Reader) => toMeasureOf(db, shown.map((entry) => entry.bundle.workOrderSizeId)))
  // Only at a step where the measures can open (./to-measure.ts); an alteration that a fitting asked for: at every step, its sheet goes with it. The
  // team leader, who gives the work, still reads whose order it is there.
  const fitted = lead ? new Map<string, string>() : await system.withClient((db: Reader) => fittedProfilesOf(db, shown.map((entry) => entry.bundle.workOrderId)))
  const persons = await system.withClient((db: Reader) => measuredPersonsOf(db, shown.flatMap((entry) => ((toMeasure.has(entry.bundle.workOrderSizeId) && look(entry.operationId)?.workCentreKind === 'CUTTING') || fitted.has(entry.bundle.workOrderId) ? [entry.bundle.workOrderSizeId] : []))))
  const codes = await system.withClient((db: Reader) => customerCodesOf(db, shown.map((entry) => entry.bundle.workOrderId)))

  const checkOf = (entry: (typeof shown)[number]): Row['check'] => {
    if (!checksReader) return null
    const check = read.checks.get(entry.bundle.id)
    if (check) return check.release ? null : { state: read.secondPerson.has(entry.bundle.id) ? 'SECOND_PERSON' : 'RELEASE' }
    return entry.passHere ? { state: 'TO_CHECK' } : null
  }
  const row = (entry: (typeof shown)[number]): Row => ({
    bundleId: entry.bundle.id,
    code: entry.bundle.code,
    picture: pictureOf(entry.bundle),
    customerCode: persons.get(entry.bundle.workOrderSizeId)?.privateCustomer ? '' : (codes.get(entry.bundle.workOrderId) ?? ''),
    step: { operationId: entry.operationId, department: look(entry.operationId) },
    state: timing.get(entry.bundle.id)?.state ?? 'WAITING',
    flags: { first: read.first.has(entry.bundle.id), late: lateOn(entry.bundle), problem: problemOn.has(entry.bundle.id), newDesign: changed.has(entry.bundle.workOrderId) || Boolean(pictureOf(entry.bundle)?.since) },
    label: words.get(entry.bundle.id)?.label ?? null,
    pieces: words.get(entry.bundle.id)?.pieces ?? null,
    worker: workerOf(entry.bundle.id),
    // owr-s5-6 (F5): the Restricted chip (a row shown to who may see it) and ONE On hold chip in the place of the state.
    restricted: restrictedOf(entry.bundle),
    repair: read.repairs.has(entry.bundle.workOrderId),
    onHold: read.held.has(entry.bundle.workOrderId),
    givenToYou: entry.given,
    size: entry.bundle.workOrderSize.size,
    toMeasure: toMeasure.get(entry.bundle.workOrderSizeId) ?? null,
    sentBack: entry.sentBack,
    check: checkOf(entry),
  })
  // S5 N25 (G1): given to the worker today first, then "Do this first", then what Quality sent back, then as the work orders come (due first).
  const rank = (entry: (typeof shown)[number]): number => (entry.given ? 0 : 4) + (read.first.has(entry.bundle.id) ? 0 : 2) + (entry.sentBack ? 0 : 1)
  const sorted = (entries: typeof shown) => [...entries].sort((a, b) => rank(a) - rank(b)).slice(0, HOME_LIMITS.rows).map(row)
  const { helpTeam } = read
  const helped = helpTeam ? await caller.withClient((db: Reader) => teamLook(db, helpTeam)) : null
  // One of another team stands in this list only to be checked here; one that waits for its release stands among those (`checks.waits`).
  const ordered = (list: 'here' | 'comingNext') => sorted(shown.filter((entry) => entry.list === list && (!hiddenFrom(entry.bundle) || (list === 'here' && entry.passHere && !waitsRelease(entry.bundle.id)))))

  return {
    department: read.department,
    forYou: forYou.map((item) => ({ ...item, picture: pictureOf(item.bundleId ? bundleOf.get(item.bundleId) : undefined) })),
    given: sorted(shown.filter((entry) => entry.given)),
    here: ordered('here'),
    comingNext: ordered('comingNext'),
    checks: checksReader ? { waits: sorted(shown.filter((entry) => waitsRelease(entry.bundle.id))), released: read.released } : null,
    otherTeam: others.filter((entry) => timing.get(entry.bundle.id)?.state === 'WAITING').length,
    helpsTeam: helped ? { id: helped.id, name: helped.name } : null,
    onlyNamed,
  }
}
