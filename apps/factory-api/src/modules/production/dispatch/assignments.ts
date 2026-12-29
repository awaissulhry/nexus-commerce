import { inWords, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { inBoth, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { SKILL_HOLD_CODE, skillHoldOf } from '@nexus/factory-domain/people/skills/qualification'
import { PRODUCTION_DISPATCH_MANAGE } from '@nexus/factory-domain/production/dispatch/permissions'
import { assignmentKindOf, byLane, DISPATCH_LIMITS, DISPATCH_REFUSALS, isPastDay, placementsOf, WRONG_WORK_CENTRE_CODE, wrongWorkCentreCheck } from '@nexus/factory-domain/production/dispatch/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { passChecks } from '../../../platform/overrides/overrides'
import { assertPersonDecides } from '../../people/privacy/decide'
import { assertAssignable, qualificationCheck } from '../../people/skills/check'
import { scanSubjectFor } from '../settings/subject'
import { contextOf, knownSite, officeOf, refuse, type DispatchContext } from './access'
import { giveDays, giveIsOver, givesToday } from './gives'
import { ASSIGNMENT_SELECT, assignmentRow, assignmentsOf, dayColumn, lockDay, operationOf, stationOf, workerOf, type AssignmentRow, type OperationRow, type Reader, type StationRow, type WorkerRow } from './store'
import { bundleFlows } from './world'
// owb-fl4 (S5 server B; `_owb-fl-common.md` § 3 "Give to…"): a basket named without its step is given at the step it is at.
import { basketPlacesOf } from '../baskets/board-store'
import { checksOf } from '../baskets/named-checks'
import { lastStepOf } from '../baskets/named-packers'
import { basketScopesOf } from '../baskets/store'
import { systemView } from '../scans/access'
// S5 N26: who had which basket (the office's history), written in each act's own command.
import { prefetchTrack, trackActs, type TrackAct, type TrackPrefetch } from '../history/track'
// S5 N25: the own-team check (G8) and "Pause for ‹name› and give" (G3).
import { heldBack } from './held-back'
import { ownTeamChecks } from './own-team'
import { closeForGive, giveOverChecks, openOfOthers } from './give-over'

/**
 * Assign an operator (B-W2b-49; MES-023, MES-028; design production.dispatch "drop an operator onto a station (assign); a
 * missing skill is a held drop with its reason, or a warning with an override reason (site rule)", floor.supervisor
 * "Reassign"; D.Lgs. 152/1997 art. 1-bis: a person decides, assertPersonDecides first in each command):
 *
 *   POST /production/dispatch/assignments                    an operator to a station for the day, or to an operation (some
 *                                                            of its bundles), at a station or not (office and the team
 *                                                            leader's floor device; production.dispatch.manage)
 *   POST /production/dispatch/assignments/:id/reassign       someone else takes this work (the same two audiences)
 *   POST /production/dispatch/assignments/:id/remove         the row goes (office: the floor role deletes nothing)
 *
 * Every write takes the lock of the site's day, reads the rows again and runs THE check (people/skills/check.ts) inside the
 * command: a hold refuses in words; a warning needs a reason, kept on the row with who decided. An authorisation is never
 * overridden. A site whose floor records name the station names no operator at all. owr-s5-ov-c1 (C48): a give of a basket someone
 * else holds today is a reassign of it (reassignEarlier), never BUNDLE_TAKEN.
 *
 * owr-s5-ov-c4 (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C45, C49; the Owner's override rule of 12-03/04), on the override kit
 * (`override: { reason, codes }`; who may pass = who may give, production.dispatch.manage):
 *   C45  a person HELD by a missing skill alone (as the team leader's Start override reads it) is the warning `override/NOT_QUALIFIED`
 *        on a give, its reassigns and a reassign; an authorisation stays `refusal/NOT_AUTHORISED`; a WARN keeps its own
 *        `overrideReason` (`refusal/OVERRIDE_REASON_NEEDED`), as before. The help-take (a worker for themself) passes no hold.
 *   C49  a station of another work centre is the warning `override/WRONG_WORK_CENTRE` ("covering another line"); an inactive station
 *        stays refused.
 * Every warning of the act in ONE 409 (all checks gathered before any write); passed, the row keeps the reason with who decided
 * (overrideReason / overrideById) and the codes, and every audit row of the act carries `overridden`.
 */

export interface AssignBody {
  readonly date?: BusinessDate | undefined
  readonly workerId: string
  readonly stationId?: string | undefined
  readonly workOrderOperationId?: string | undefined
  readonly bundleIds?: readonly string[] | undefined
  readonly overrideReason?: string | undefined
  readonly note?: string | undefined
  /** owr-s5-ov-c4 (C45, C49): a skill hold, another work centre, passed with a reason (the override kit). */
  readonly override?: OverrideInput | undefined
}

export interface ReassignBody {
  readonly version: number
  readonly workerId: string
  readonly overrideReason?: string | undefined
  /** owr-s5-ov-c4 (C45): a skill hold passed with a reason (the override kit). */
  readonly override?: OverrideInput | undefined
}

export const DISPATCHED: readonly string[] = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD']

export const assignmentView = (row: AssignmentRow) => ({
  id: row.id,
  kind: assignmentKindOf(row),
  day: row.workDate.toISOString().slice(0, 10),
  lineId: row.lineId,
  stationId: row.stationId,
  workOrderId: row.workOrderId,
  workOrderOperationId: row.workOrderOperationId,
  bundleIds: [...row.bundleIds],
  workerId: row.workerId,
  sequence: row.sequence,
  overridden: row.overrideReason !== null,
  note: row.note,
  version: row.version,
})

export type Override = { readonly reason: string; readonly codes: readonly string[] } | null

/** The check of one person on the work named: a hold refuses; a warning needs the reason, whose words stay on the row. */
export async function checkPerson(tx: CommandTx, workerId: string, work: { readonly workOrderOperationId?: string | null | undefined; readonly stationId?: string | null | undefined }, overrideReason: string | null | undefined, now: Date): Promise<Override> {
  const check = await qualificationCheck(tx, { workerId, workOrderOperationId: work.workOrderOperationId ?? null, stationId: work.stationId ?? null }, { names: 'DISPLAY', now })
  return assertAssignable(check, overrideReason)
}

/**
 * owr-s5-ov-c4 (C45): THE person check for an act that may pass a skill hold (a give, its reassigns, a reassign, the board's move): a
 * hold of a missing skill alone comes back as `hold` (the kit's NOT_QUALIFIED, passed or refused with the act's other warnings); an
 * authorisation refuses, a WARN needs its own reason, as checkPerson.
 */
export interface PersonCheck {
  /** A WARN passed with the act's `overrideReason` (as before). */
  readonly override: Override
  /** A hold of a missing skill alone: its words and its findings' codes. */
  readonly hold: { readonly words: string; readonly it?: string | undefined; readonly codes: readonly string[] } | null
}

export async function personCheck(tx: CommandTx, workerId: string, work: { readonly workOrderOperationId?: string | null | undefined; readonly stationId?: string | null | undefined }, overrideReason: string | null | undefined, now: Date): Promise<PersonCheck> {
  const check = await qualificationCheck(tx, { workerId, workOrderOperationId: work.workOrderOperationId ?? null, stationId: work.stationId ?? null }, { names: 'DISPLAY', now })
  const hold = skillHoldOf(check)
  return hold ? { override: null, hold } : { override: assertAssignable(check, overrideReason), hold: null }
}

/** owr-s5-ov-c4: several person checks as one (the WARNs' first reason and every code; the holds' words and codes). */
export function mergedChecks(checks: readonly PersonCheck[]): PersonCheck {
  const warned = checks.flatMap((check) => (check.override ? [check.override] : []))
  const held = checks.flatMap((check) => (check.hold ? [check.hold] : []))
  return {
    override: warned.length > 0 ? { reason: warned[0]!.reason, codes: [...new Set(warned.flatMap((override) => override.codes))] } : null,
    hold: held.length > 0 ? { words: [...new Set(held.map((hold) => hold.words))].join(' '), it: [...new Set(held.map((hold) => hold.it ?? hold.words))].join(' '), codes: [...new Set(held.flatMap((hold) => hold.codes))] } : null,
  }
}

/** owr-s5-ov-c4: the kit's check of a skill hold (NOT_QUALIFIED, today's refusal code), or none. */
export const skillHoldCheck = (check: PersonCheck): CheckResult[] => (check.hold ? [{ code: SKILL_HOLD_CODE, ...inBoth(check.hold.words, check.hold.it ?? check.hold.words), overridable: true }] : [])

/** owr-s5-ov-c4: what the kit passed in the act: its reason, and whether a station of another work centre was passed. */
export interface KitPass {
  readonly reason: string
  readonly wrongCentre: boolean
}

/** owr-s5-ov-c4: the act's warnings passed in ONE go (the override kit); null when none was due. */
export async function passDispatchChecks(tools: Pick<CommandTools, 'tx' | 'overridden'>, checks: readonly CheckResult[], override: OverrideInput | null | undefined): Promise<KitPass | null> {
  const unique = [...new Map(checks.map((check) => [check.code, check])).values()]
  const passed = await passChecks(tools, unique, override)
  return passed.length > 0 ? { reason: (override?.reason ?? '').trim(), wrongCentre: passed.some((check) => check.code === WRONG_WORK_CENTRE_CODE) } : null
}

/**
 * owr-s5-ov-c4: what a row keeps — a WARN's own reason as before; else the kit's reason when it passed something of this row (its skill
 * hold, its station of another work centre), with the codes (the findings', WRONG_WORK_CENTRE).
 */
export function rowOverride(person: PersonCheck, kit: KitPass | null): Override {
  const centre = kit?.wrongCentre ? [WRONG_WORK_CENTRE_CODE] : []
  if (person.override) return { reason: person.override.reason, codes: [...new Set([...person.override.codes, ...centre])] }
  const codes = [...(kit && person.hold ? person.hold.codes : []), ...centre]
  return kit && codes.length > 0 ? { reason: kit.reason, codes } : null
}

/** The person against a station and the operations queued at it that day (each checked: the worst decides). */
async function checkStation(tx: CommandTx, workerId: string, stationId: string, rows: readonly AssignmentRow[], overrideReason: string | null | undefined, now: Date): Promise<PersonCheck> {
  const operations = [...new Set(rows.flatMap((row) => (row.stationId === stationId && row.workOrderOperationId ? [row.workOrderOperationId] : [])))].slice(0, DISPATCH_LIMITS.stationOperationsChecked)
  const checks: PersonCheck[] = [await personCheck(tx, workerId, { stationId }, overrideReason, now)]
  for (const workOrderOperationId of operations) checks.push(await personCheck(tx, workerId, { stationId, workOrderOperationId }, overrideReason, now))
  return mergedChecks(checks)
}

export function emitChange(tools: Pick<CommandTools, 'emit'>, site: { readonly id: string; readonly companyId: string }, day: BusinessDate, change: 'ASSIGNED' | 'REASSIGNED' | 'MOVED' | 'REMOVED', rows: readonly { readonly id: string; readonly lineId: string | null; readonly stationId: string | null }[], work: { readonly workOrderId: string | null; readonly workOrderOperationId: string | null }): void {
  const unique = (values: readonly (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null))]
  tools.emit({
    type: 'dispatch.assignment_changed',
    subject: site.id,
    companyId: site.companyId,
    siteId: site.id,
    payload: { siteId: site.id, workDate: day, change, assignmentIds: unique(rows.map((row) => row.id)), lineIds: unique(rows.map((row) => row.lineId)), stationIds: unique(rows.map((row) => row.stationId)), ...work },
  })
}

/** A person of the site who can be named here. */
export function assertNameable(worker: WorkerRow | null, siteId: string): asserts worker is WorkerRow {
  if (!worker || worker.siteId !== siteId || worker.status !== 'ACTIVE') refuse(DISPATCH_REFUSALS.WORKER_INACTIVE)
}

/** An inactive station refuses; owr-s5-ov-c4 (C49): one of another work centre is the kit's warning WRONG_WORK_CENTRE (null: none). */
export function stationDoes(station: StationRow, operation: Pick<OperationRow, 'workCentreId'> | null): CheckResult | null {
  if (station.status !== 'ACTIVE') refuse(DISPATCH_REFUSALS.STATION_INACTIVE)
  return operation && station.workCentreId !== operation.workCentreId ? wrongWorkCentreCheck(station.code) : null
}

function bodyIssues(body: AssignBody): Issue[] {
  const issues: Issue[] = []
  if (!body.stationId && !body.workOrderOperationId) issues.push({ path: 'body/stationId', ...inWords('Name a station or an operation.', 'Indica una postazione o un’operazione.') })
  if (body.bundleIds?.length && !body.workOrderOperationId) issues.push({ path: 'body/bundleIds', ...inWords('Bundles go with an operation.', 'I cesti vanno insieme a un’operazione.') })
  if (body.bundleIds && new Set(body.bundleIds).size !== body.bundleIds.length) issues.push({ path: 'body/bundleIds', ...inWords('Each bundle once.', 'Ogni cesto una sola volta.') })
  return issues
}

/**
 * owb-fl4 (S5 server B; design "Give to…"): baskets named WITHOUT their step are given at the step they are at (the ONE pair
 * basketRoute + basketPlace: scans plus hand moves and route edits). All of them at one step of one work order, else the words
 * say so; a basket ready to ship has nothing left to give. A STATION site still names no worker (today's rule, in the command).
 */
/**
 * A ready basket has nothing left to work on, and is given for one thing: who packs a RESTRICTED order is named by its leader (../baskets/named-packers.ts), on
 * the floor. The give names the baskets at their work order's last step; null: it is no such give.
 */
async function packingStepOf(caller: CommandCaller, context: DispatchContext, body: AssignBody): Promise<string | null> {
  if (context.audience !== 'floor') return null
  const ids = body.bundleIds!
  return systemView(caller).withClient(async (db: Reader) => {
    const bundles = await db.bundle.findMany({ where: { id: { in: [...ids] }, siteId: context.siteId, status: 'ACTIVE' }, select: { id: true, workOrderId: true, workOrderSizeId: true, workOrder: { select: { companyId: true } } } })
    const [first] = bundles
    if (!first || bundles.length !== ids.length || bundles.some((bundle) => bundle.workOrderId !== first.workOrderId)) return null
    const scopes = await basketScopesOf(db, bundles)
    if (bundles.some((bundle) => !scopes.get(bundle.id)?.restricted)) return null
    if (!(await checksOf(db, { tenantId: context.tenantId, companyId: first.workOrder.companyId, siteId: context.siteId }, body.workerId)).packs) return null
    return lastStepOf(db, first.workOrderId)
  })
}

async function withBasketStep(caller: CommandCaller, context: DispatchContext, body: AssignBody): Promise<AssignBody & { readonly forPacking?: true }> {
  if (!body.bundleIds?.length || body.workOrderOperationId) return body
  const places = await caller.withClient((db: Reader) => basketPlacesOf(db, body.bundleIds!))
  if (body.bundleIds.some((id) => !places.has(id))) throw new NotFoundError('Basket not found.')
  const steps = new Set(body.bundleIds.map((id) => places.get(id)!.operationId))
  const last = steps.has(null) && steps.size === 1 ? await packingStepOf(caller, context, body) : null
  if (last !== null) return { ...body, workOrderOperationId: last, forPacking: true }
  if (steps.has(null)) throw new ValidationError('A basket that is ready to ship has nothing left to give.', [{ path: 'body/bundleIds', ...inWords('Leave out the baskets that are ready to ship.', 'Togli i cesti pronti da spedire.') }], 'Un cesto pronto da spedire non ha più niente da assegnare.')
  if (steps.size > 1) throw new ValidationError('These baskets are at different steps: give them one step at a time.', [{ path: 'body/bundleIds', ...inWords('Pick baskets at the same step.', 'Scegli cesti che sono allo stesso passo.') }], 'Questi cesti sono a passi diversi: assegnali un passo alla volta.')
  return { ...body, workOrderOperationId: [...steps][0]! }
}

/** The give's audit action (take-back.ts reads it: a give this device made), also when another command gives (owr-s5-15). */
export const GIVE_ACTION = 'production.assignOperator'

/**
 * owr-s5-15: a give checked and placed before its command — the body with its basket's step (Give to… naming baskets only), the
 * site, and the caller's right there (production.dispatch.manage, every customer: knownSite).
 */
export interface PreparedAssign {
  readonly context: DispatchContext
  readonly site: Awaited<ReturnType<typeof knownSite>>
  readonly body: AssignBody
  /** The baskets are ready, and the person is named to pack them (packingStepOf): no work goes to them, and nobody loses any. */
  readonly forPacking?: true | undefined
  /** The days whose gives stand now (./gives.ts giveDays): in a night shift also the evening's. */
  readonly days: readonly BusinessDate[]
  /** S5 N26: what the history needs that the floor role cannot read (history/track.ts prefetchTrack; none in the office). */
  readonly track?: TrackPrefetch | undefined
  /** S5 N25 (G8): a floor team leader's own-team warnings (./own-team.ts), passed with the give's other warnings in ONE go. */
  readonly teamChecks?: (() => readonly CheckResult[]) | undefined
  /** S5 N25 (G6): the history group of a whole order given at once (one Undo for all); none: the give's own. */
  readonly groupId?: string | undefined
}

/** The checks of a give before its command (POST /production/dispatch/assignments; owr-s5-15: the answer of the locked basket's ask). */
export async function prepareAssign(caller: CommandCaller, sent: AssignBody): Promise<PreparedAssign> {
  const context = contextOf(caller)
  // owb-fl4: Give to… may name the baskets only.
  const { forPacking, ...body } = await withBasketStep(caller, context, sent)
  const issues = bodyIssues(body)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  const { siteId, workOrderId } = await caller.withClient(async (db: Reader) => {
    const station = body.stationId ? await stationOf(db, body.stationId) : null
    if (body.stationId && !station) throw new NotFoundError('Station not found.')
    const operation = body.workOrderOperationId ? await operationOf(db, body.workOrderOperationId) : null
    if (body.workOrderOperationId && !operation) throw new NotFoundError('Work order operation not found.')
    if (station && operation && station.siteId !== operation.siteId) throw new NotFoundError('Station not found.')
    return { siteId: (station?.siteId ?? operation?.siteId)!, workOrderId: operation?.workOrderId ?? null }
  })
  const site = await knownSite(caller, context, siteId, PRODUCTION_DISPATCH_MANAGE)
  const track = workOrderId ? await prefetchTrack(caller, { workOrderIds: [workOrderId], bundleIds: body.bundleIds ?? [] }) : undefined
  // S5 N25 (G8): on the floor, another team's basket or person is a warning; another team's restricted order refuses here.
  // Said inside the command (./held-back.ts): a repeat of a give that worked is answered, never refused by what it changed.
  const teamChecks = await heldBack(async () => (workOrderId ? ownTeamChecks(caller, context, { bundleIds: body.bundleIds ?? [], wholeSteps: body.bundleIds?.length ? [] : [{ workOrderId, operationId: body.workOrderOperationId! }], personId: body.workerId }) : []))
  return { context, site, body, ...(forPacking ? { forPacking } : {}), days: await giveDays(caller, site.id, serverClock.now()), track, teamChecks }
}

/**
 * S5 N26: the history of one dispatch row changing hands (a reassign: PASSED_ON from who had it, GIVEN when nobody did; the office's
 * remove: REMOVED, the floor's take back: TAKEN_BACK, from who had it — nothing for a station's queue) — each basket it names, or the whole step. A row of a station alone
 * (no work order) is not a basket's.
 */
export function rowActs(row: Pick<AssignmentRow, 'id' | 'siteId' | 'workOrderId' | 'workOrderOperationId' | 'bundleIds' | 'workerId'>, act: 'PASSED_ON' | 'REMOVED' | 'TAKEN_BACK', toWorkerId: string | null, extra: Pick<TrackAct, 'by'> = {}): TrackAct[] {
  if (!row.workOrderId) return []
  if (act !== 'PASSED_ON' && !row.workerId) return []
  const shape = act === 'PASSED_ON' && !row.workerId ? 'GIVEN' : act
  const bundles: (string | null)[] = row.bundleIds.length === 0 ? [null] : [...row.bundleIds]
  return bundles.map((bundleId) => ({ act: shape, siteId: row.siteId, workOrderId: row.workOrderId, operationId: row.workOrderOperationId, bundleId, toWorkerId, fromWorkerId: row.workerId, source: { type: 'DispatchAssignment', id: row.id }, ...extra }))
}

/**
 * S5 N26: a give's history — each basket given (GIVEN), or PASSED_ON from who held it today (an earlier row the give reassigned or
 * took baskets from; a station's queue holds for no person: GIVEN), with the row that holds it now; a give that names no basket is the
 * whole step. A give of a station alone (no work order) is not a basket's.
 */
export function giveActs(input: {
  readonly siteId: string
  readonly operation: { readonly id: string; readonly workOrderId: string } | null
  readonly workerId: string
  readonly given: readonly string[]
  readonly holders: ReadonlyMap<string, string | null>
  readonly rowOf: (bundleId: string | null) => string
}): TrackAct[] {
  if (!input.operation) return []
  const base = { siteId: input.siteId, workOrderId: input.operation.workOrderId, operationId: input.operation.id, toWorkerId: input.workerId }
  if (input.given.length === 0) return [{ ...base, act: 'GIVEN', bundleId: null, source: { type: 'DispatchAssignment', id: input.rowOf(null) } }]
  return input.given.map((bundleId): TrackAct => {
    const from = input.holders.get(bundleId) ?? null
    return { ...base, act: from ? 'PASSED_ON' : 'GIVEN', bundleId, fromWorkerId: from, source: { type: 'DispatchAssignment', id: input.rowOf(bundleId) } }
  })
}

/**
 * The give inside a command (owr-s5-15: Give to…'s command body as it was, so the answer of the locked basket's ask writes exactly the
 * same rows): a person decides, the site's day locked, the rules and THE person check, the assignment, its audit row (GIVE_ACTION) and
 * dispatch.assignment_changed.
 */
export async function assignInCommand(tools: CommandTools, prepared: PreparedAssign): Promise<{ readonly assignment: ReturnType<typeof assignmentView>; readonly overridden: boolean; readonly backTo: string | null }> {
  const { tx, now } = tools
  const { context, site, body } = prepared
  const decidedBy = assertPersonDecides(tools.context, 'DISPATCH_ASSIGNMENT')
  const teamChecks = prepared.teamChecks?.() ?? [] // first: another team's restricted order refuses before anything is said of it
  const today = businessDate(now, site.timezone)
  const day = body.date ?? today
  if (isPastDay(day, today)) refuse(DISPATCH_REFUSALS.PAST_DAY)
  if ((await scanSubjectFor(tx, site.id)) !== 'WORKER') refuse(DISPATCH_REFUSALS.SITE_NAMES_NO_WORKERS)
  // After midnight in a night shift the gives of its evening still stand: a basket goes on from them too, and nobody else keeps it.
  const evenings = day === today ? prepared.days.filter((one) => one < day) : []
  for (const one of [...evenings, day]) await lockDay(tx, context.tenantId, site.id, one)
  const worker = await workerOf(tx, body.workerId)
  assertNameable(worker, site.id)
  const station = body.stationId ? await stationOf(tx, body.stationId) : null
  const operation = body.workOrderOperationId ? await operationOf(tx, body.workOrderOperationId) : null
  const packing = prepared.forPacking === true
  if (operation && !DISPATCHED.includes(operation.workOrder.status) && !(packing && operation.workOrder.status === 'COMPLETED')) refuse(DISPATCH_REFUSALS.NOT_RELEASED)
  // owr-s5-ov-c4 (C49): a station of another work centre waits for the reason below, with the act's other warnings.
  const wrongCentre = station ? stationDoes(station, operation) : null
  const rows = await assignmentsOf(tx, site.id, day)
  const bundleIds = [...(body.bundleIds ?? [])]
  // owr-s5-ov-c1 (C48): the rows of someone else that name a basket of this give today (it becomes a reassign of them), and the
  // baskets this person holds already today (never named twice).
  let earlier: AssignmentRow[] = []
  let theirs = new Set<string>()
  if (operation) {
    const opRows = rows.filter((row) => row.workOrderOperationId === operation.id)
    const flows = await bundleFlows(tx, [operation.workOrderId])
    const open = flows.bundlesOf(operation.workOrderId).filter((bundle) => !flows.reported(bundle.id, operation.id)).map((bundle) => bundle.id)
    if (!packing && bundleIds.some((id) => !open.includes(id))) refuse(DISPATCH_REFUSALS.BUNDLE_NOT_OPEN)
    const { placements } = placementsOf(opRows, open)
    if (opRows.some((row) => row.workerId === worker.id && row.stationId === (station?.id ?? null) && sameBundles(row.bundleIds, bundleIds))) refuse(DISPATCH_REFUSALS.ALREADY_ASSIGNED)
    // owr-s5-ov-c1 (BLOCKS.md C48, BUG): a basket given to someone else today was refused BUNDLE_TAKEN ("move the bundle instead"), and
    // the floor's Give window has no move. Now the give is a REASSIGN of it (the same right, production.dispatch.manage): the earlier
    // assignment ends for these baskets, the new one starts, both audited (reassignEarlier). Baskets this person holds already today
    // are theirs: all of them → ALREADY_ASSIGNED, as before.
    const standing = [...(evenings.length > 0 ? (await givesToday(tx as unknown as Reader, site.id, evenings)).filter((row) => row.workOrderOperationId === operation.id) : []), ...opRows]
    theirs = new Set(standing.filter((row) => row.workerId === worker.id).flatMap((row) => row.bundleIds))
    if (bundleIds.length > 0 && bundleIds.every((id) => theirs.has(id))) refuse(DISPATCH_REFUSALS.ALREADY_ASSIGNED)
    earlier = bundleIds.length === 0 || packing ? [] : standing.filter((row) => row.workerId !== worker.id && row.bundleIds.some((id) => bundleIds.includes(id) && !theirs.has(id)))
    const whole = placements.find((placement) => placement.whole)
    if (bundleIds.length === 0 && whole?.stationId && station && whole.stationId !== station.id) refuse(DISPATCH_REFUSALS.WHOLE_ELSEWHERE)
  } else if (rows.some((row) => row.workOrderOperationId === null && row.stationId === station!.id && row.workerId === worker.id)) {
    refuse(DISPATCH_REFUSALS.ALREADY_ASSIGNED)
  }
  const person = packing ? { override: null, hold: null } : operation ? await personCheck(tx, worker.id, { workOrderOperationId: operation.id, stationId: station?.id }, body.overrideReason, now) : await checkStation(tx, worker.id, station!.id, rows, body.overrideReason, now)
  // owr-s5-ov-c1 (C48): the earlier rows of these baskets end for them; the baskets no reassigned row took get the new row below.
  let made = bundleIds.filter((id) => !theirs.has(id))
  // owr-s5-ov-c4 (C45): the person checked on each earlier row the give takes whole (reassigned in place), BEFORE any write.
  const given = new Set(made)
  const earlierChecks = new Map<string, PersonCheck>()
  for (const row of earlier) if (row.bundleIds.every((id) => given.has(id))) earlierChecks.set(row.id, await personCheck(tx, worker.id, { workOrderOperationId: row.workOrderOperationId, stationId: station?.id ?? row.stationId }, body.overrideReason, now))
  // S5 N25 (G3): someone else has a basket of the give OPEN at its step (running or paused): their stretch is closed by the give
  // (./give-over.ts) — running work is the warning TAKE_OVER_RUNNING ("Pause for ‹name› and give"), paused work closes with no reason.
  const others = operation && day === today ? await openOfOthers(tools, { tenantId: context.tenantId, siteId: site.id, workOrderId: operation.workOrderId, operationId: operation.id, bundleIds: made, workerId: worker.id }) : []
  // owr-s5-ov-c4 (C45, C49): every warning of the give in ONE go — a skill hold, a station of another work centre; S5 N25: another
  // team's basket or person (G8), someone's running work (G3).
  const kit = await passDispatchChecks(tools, [...(wrongCentre ? [wrongCentre] : []), ...skillHoldCheck(mergedChecks([person, ...earlierChecks.values()])), ...teamChecks, ...giveOverChecks(others)], body.override)
  const override = rowOverride(person, kit)
  // S5 N26: who held each basket of the give today (an earlier row's person; a station's queue: nobody), and the row that holds it now.
  const holders = new Map<string, string | null>()
  for (const row of earlier) for (const bundleId of row.bundleIds) if (given.has(bundleId)) holders.set(bundleId, row.workerId)
  // S5 N25 (Undo after a give over a give): the one person every basket of the give came from — the Undo gives it back to them (a
  // reassign of the answered row), never a take back of a row that is not a new give. null: from nobody, or from several.
  const froms = new Set([...given].map((bundleId) => holders.get(bundleId) ?? null))
  const backTo = given.size > 0 && froms.size === 1 && !froms.has(null) ? [...froms][0]! : null
  // S5 N25 (G3): the open stretches closed now (their time kept); the history names their worker as who the basket passed on from.
  const closed = operation ? await closeForGive(tools, { workOrderId: operation.workOrderId, operationId: operation.id, open: others, actorId: context.actorId, deviceId: context.audience === 'floor' ? context.deviceId : null, givenTo: worker.id }) : new Map<string, string>()
  for (const [bundleId, workerId] of closed) if (!holders.get(bundleId)) holders.set(bundleId, workerId)
  const holdingRow = new Map<string, string>()
  const track = (newRow: string | null) =>
    trackActs(tools, giveActs({ siteId: site.id, operation: operation ? { id: operation.id, workOrderId: operation.workOrderId } : null, workerId: worker.id, given: bundleIds.filter((bundleId) => !theirs.has(bundleId)), holders, rowOf: (bundleId) => (bundleId ? (holdingRow.get(bundleId) ?? newRow!) : newRow!) }), { prefetch: prepared.track, ...(prepared.groupId ? { groupId: prepared.groupId } : {}) })
  if (earlier.length > 0) {
    const reassigned = await reassignEarlier(tools, { site, day, worker, station, checks: earlierChecks, kit, decidedBy, earlier, bundleIds: made })
    for (const [bundleId, rowId] of reassigned.takenBy) holdingRow.set(bundleId, rowId)
    made = reassigned.left
    if (made.length === 0) {
      await track(null)
      return { assignment: assignmentView(reassigned.first!), overridden: override !== null || reassigned.overridden, backTo }
    }
  }
  const id = newId()
  const created = await tx.dispatchAssignment.create({
    data: {
      id,
      siteId: site.id,
      workDate: dayColumn(day),
      lineId: station?.lineId ?? null,
      stationId: station?.id ?? null,
      workOrderId: operation?.workOrderId ?? null,
      workOrderOperationId: operation?.id ?? null,
      bundleIds: made,
      workerId: worker.id,
      employeeId: worker.employeeId,
      overrideReason: override?.reason ?? null,
      overrideById: override ? decidedBy : null,
      note: body.note?.trim() || null,
      createdAt: now,
      updatedAt: now,
      createdById: context.actorId,
    },
    select: ASSIGNMENT_SELECT,
  })
  tools.audit({ action: GIVE_ACTION, recordType: 'DispatchAssignment', recordId: id, companyId: site.companyId, siteId: site.id, after: { workDate: day, stationId: created.stationId, workOrderOperationId: created.workOrderOperationId, bundleIds: made, workerId: worker.id, override: override ? { codes: override.codes } : null }, ...(override ? { reason: override.reason } : {}) })
  emitChange(tools, site, day, 'ASSIGNED', [created], { workOrderId: created.workOrderId, workOrderOperationId: created.workOrderOperationId })
  await track(id)
  return { assignment: assignmentView(created), overridden: override !== null, backTo }
}

/** POST /production/dispatch/assignments. */
export async function assignOperator(caller: CommandCaller, sent: AssignBody, idempotencyKey?: string) {
  const prepared = await prepareAssign(caller, sent)
  // The receipt keeps what was sent (a resend after the basket moved on answers from it).
  const { result } = await command(caller, { name: GIVE_ACTION, idempotencyKey, input: sent }, async (tools) => assignInCommand(tools, prepared))
  return result
}

const sameBundles = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id))

/** owr-s5-ov-c1 (C48): the audit action of an earlier row a give reassigns (the office's reassign writes the same). */
export const REASSIGN_ACTION = 'production.reassignOperator'

/**
 * owr-s5-ov-c1 (BLOCKS.md § 2 row C48, BUG): a give (Give to…, its locked-basket answer) of baskets someone else holds today is a
 * REASSIGN of them — the same right as the give, production.dispatch.manage. Each earlier row (another person's, or a station's queue)
 * naming a basket of the give, in lane order:
 *   - a row that names other baskets too keeps them: the give's baskets leave its list;
 *   - a row that names only baskets of the give is reassigned in place to the new person (the floor role deletes no row; the office's
 *     reassign does the same), at the give's station when it names one, else where it was; THE person check runs again for that
 *     row's own station (an authorisation is never overridden; a warning takes the give's reason, as a give does).
 * The earlier assignment ends for those baskets and the new one starts: each changed row has its audit row (before → after; the
 * override's codes and reason) and dispatch.assignment_changed REASSIGNED. The give's own Undo (the floor's give back: today's
 * reassign of the answered row to who held it) still gives the basket back. Answers the first row reassigned in place, whether any
 * check needed the reason, and the baskets no reassigned row took (the caller's new row gives them).
 */
async function reassignEarlier(
  tools: CommandTools,
  input: {
    readonly site: { readonly id: string; readonly companyId: string }
    readonly day: BusinessDate
    readonly worker: WorkerRow
    readonly station: StationRow | null
    /** owr-s5-ov-c4 (C45): the person checked on each row taken whole (the give gathered them before any write), and the kit's pass. */
    readonly checks: ReadonlyMap<string, PersonCheck>
    readonly kit: KitPass | null
    readonly decidedBy: string
    readonly earlier: readonly AssignmentRow[]
    readonly bundleIds: readonly string[]
  },
): Promise<{ readonly first: AssignmentRow | null; readonly left: string[]; readonly overridden: boolean; readonly takenBy: ReadonlyMap<string, string> }> {
  const { tx, now } = tools
  const given = new Set(input.bundleIds)
  // S5 N26: the baskets each row reassigned in place holds now (the give's history names that row; assignInCommand tracks them).
  const taken = new Map<string, string>()
  let first: AssignmentRow | null = null
  let overridden = false
  for (const row of [...input.earlier].sort(byLane)) {
    const kept = row.bundleIds.filter((id) => !given.has(id))
    const scope = { recordType: 'DispatchAssignment', recordId: row.id, companyId: input.site.companyId, siteId: input.site.id }
    if (kept.length > 0) {
      const { count } = await tx.dispatchAssignment.updateMany({ where: { id: row.id, version: row.version }, data: { bundleIds: kept, version: { increment: 1 }, updatedAt: now } })
      if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
      tools.audit({ action: REASSIGN_ACTION, ...scope, before: { bundleIds: [...row.bundleIds], workerId: row.workerId }, after: { bundleIds: kept, workerId: row.workerId, givenTo: input.worker.id, moved: row.bundleIds.filter((id) => given.has(id)) } })
      continue
    }
    const stationId = input.station?.id ?? row.stationId
    const override = rowOverride(input.checks.get(row.id) ?? { override: null, hold: null }, input.kit)
    overridden ||= override !== null
    const place = input.station ? { stationId: input.station.id, lineId: input.station.lineId } : {}
    const { count } = await tx.dispatchAssignment.updateMany({
      where: { id: row.id, version: row.version },
      // A give of the evening before goes on as one of today: it is with the new person also when the night is over.
      data: { workDate: dayColumn(input.day), workerId: input.worker.id, employeeId: input.worker.employeeId, ...place, overrideReason: override?.reason ?? null, overrideById: override ? input.decidedBy : null, version: { increment: 1 }, updatedAt: now },
    })
    if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
    tools.audit({
      action: REASSIGN_ACTION,
      ...scope,
      before: { workerId: row.workerId, stationId: row.stationId, bundleIds: [...row.bundleIds] },
      after: { workerId: input.worker.id, stationId, bundleIds: [...row.bundleIds], given: true, override: override ? { codes: override.codes } : null },
      ...(override ? { reason: override.reason } : {}),
    })
    for (const id of row.bundleIds) taken.set(id, row.id)
    first ??= (await assignmentRow(tx, row.id))!
  }
  emitChange(tools, input.site, input.day, 'REASSIGNED', input.earlier, { workOrderId: input.earlier[0]!.workOrderId, workOrderOperationId: input.earlier[0]!.workOrderOperationId })
  return { first, left: input.bundleIds.filter((id) => !taken.has(id)), overridden, takenBy: taken }
}

async function knownRow(caller: CommandCaller, context: DispatchContext, assignmentId: string) {
  const row = await caller.withClient((db: Reader) => assignmentRow(db, assignmentId))
  if (!row) throw new NotFoundError('Assignment not found.')
  const site = await knownSite(caller, context, row.siteId, PRODUCTION_DISPATCH_MANAGE).catch(() => {
    throw new NotFoundError('Assignment not found.')
  })
  return { row, site }
}

/** POST /production/dispatch/assignments/:id/reassign: someone else takes this work (the qualification check runs again). */
export async function reassign(caller: CommandCaller, assignmentId: string, body: ReassignBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  const { row: known, site } = await knownRow(caller, context, assignmentId)
  const track = known.workOrderId ? await prefetchTrack(caller, { workOrderIds: [known.workOrderId], bundleIds: known.bundleIds }) : undefined
  // S5 N25 (G8): on the floor, another team's basket or person is a warning; another team's restricted order refuses here.
  const held = await heldBack(async () =>
    known.workOrderId && known.workOrderOperationId ? ownTeamChecks(caller, context, { bundleIds: known.bundleIds, wholeSteps: known.bundleIds.length > 0 ? [] : [{ workOrderId: known.workOrderId, operationId: known.workOrderOperationId }], personId: body.workerId }) : [],
  )
  const days = await giveDays(caller, site.id, serverClock.now())
  const { result } = await command(caller, { name: 'production.reassignOperator', idempotencyKey, input: { assignmentId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const decidedBy = assertPersonDecides(tools.context, 'DISPATCH_ASSIGNMENT')
    const teamChecks = held()
    const day = known.workDate.toISOString().slice(0, 10)
    if (giveIsOver(day, days)) refuse(DISPATCH_REFUSALS.PAST_DAY)
    if ((await scanSubjectFor(tx, site.id)) !== 'WORKER') refuse(DISPATCH_REFUSALS.SITE_NAMES_NO_WORKERS)
    await lockDay(tx, context.tenantId, site.id, day)
    const row = await assignmentRow(tx, assignmentId)
    if (!row) throw new NotFoundError('Assignment not found.')
    if (row.version !== body.version) refuse(DISPATCH_REFUSALS.STALE)
    const worker = await workerOf(tx, body.workerId)
    assertNameable(worker, site.id)
    if (row.workerId === worker.id) refuse(DISPATCH_REFUSALS.ALREADY_ASSIGNED)
    const rows = await assignmentsOf(tx, site.id, day)
    const person = row.workOrderOperationId ? await personCheck(tx, worker.id, { workOrderOperationId: row.workOrderOperationId, stationId: row.stationId }, body.overrideReason, now) : await checkStation(tx, worker.id, row.stationId!, rows, body.overrideReason, now)
    // S5 N25 (G3): someone else's open work on the row's baskets at its step (today) is closed by the reassign (./give-over.ts).
    const others = row.workOrderId && row.workOrderOperationId && days.includes(day) ? await openOfOthers(tools, { tenantId: context.tenantId, siteId: site.id, workOrderId: row.workOrderId, operationId: row.workOrderOperationId, bundleIds: row.bundleIds, workerId: worker.id }) : []
    // owr-s5-ov-c4 (C45): a skill hold passed with a reason (the override kit); the row keeps it with who decided. S5 N25: with the
    // own-team warnings (G8) and someone's running work (G3), in ONE go.
    const override = rowOverride(person, await passDispatchChecks(tools, [...skillHoldCheck(person), ...teamChecks, ...giveOverChecks(others)], body.override))
    if (row.workOrderId && row.workOrderOperationId) await closeForGive(tools, { workOrderId: row.workOrderId, operationId: row.workOrderOperationId, open: others, actorId: context.actorId, deviceId: context.audience === 'floor' ? context.deviceId : null, givenTo: worker.id })
    const { count } = await tx.dispatchAssignment.updateMany({
      where: { id: row.id, version: row.version },
      data: { workerId: worker.id, employeeId: worker.employeeId, overrideReason: override?.reason ?? null, overrideById: override ? decidedBy : null, version: { increment: 1 }, updatedAt: now },
    })
    if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
    tools.audit({ recordType: 'DispatchAssignment', recordId: row.id, companyId: site.companyId, siteId: site.id, before: { workerId: row.workerId }, after: { workerId: worker.id, override: override ? { codes: override.codes } : null }, ...(override ? { reason: override.reason } : {}) })
    emitChange(tools, site, day, 'REASSIGNED', [row], { workOrderId: row.workOrderId, workOrderOperationId: row.workOrderOperationId })
    await trackActs(tools, rowActs(row, 'PASSED_ON', worker.id), { prefetch: track })
    const after = await assignmentRow(tx, row.id)
    // S5 N25: the Undo of a reassign gives the row back to who had it (null: a station's queue).
    return { assignment: assignmentView(after!), overridden: override !== null, backTo: row.workerId }
  })
  return result
}

/** POST /production/dispatch/assignments/:id/remove (office). */
export async function removeAssignment(caller: CommandCaller, assignmentId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const { row: known, site } = await knownRow(caller, context, assignmentId)
  const days = await giveDays(caller, site.id, serverClock.now())
  const { result } = await command(caller, { name: 'production.removeDispatchAssignment', idempotencyKey, input: { assignmentId, ...body } }, async (tools) => {
    const { tx } = tools
    const day = known.workDate.toISOString().slice(0, 10)
    if (giveIsOver(day, days)) refuse(DISPATCH_REFUSALS.PAST_DAY)
    await lockDay(tx, context.tenantId, site.id, day)
    const row = await assignmentRow(tx, assignmentId)
    if (!row) throw new NotFoundError('Assignment not found.')
    if (row.version !== body.version) refuse(DISPATCH_REFUSALS.STALE)
    const { count } = await tx.dispatchAssignment.deleteMany({ where: { id: row.id, version: row.version } })
    if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
    tools.audit({ recordType: 'DispatchAssignment', recordId: row.id, companyId: site.companyId, siteId: site.id, before: { workDate: day, stationId: row.stationId, workOrderOperationId: row.workOrderOperationId, bundleIds: [...row.bundleIds], workerId: row.workerId } })
    emitChange(tools, site, day, 'REMOVED', [row], { workOrderId: row.workOrderId, workOrderOperationId: row.workOrderOperationId })
    await trackActs(tools, rowActs(row, 'REMOVED', null))
    return { removed: row.id }
  })
  return result
}

