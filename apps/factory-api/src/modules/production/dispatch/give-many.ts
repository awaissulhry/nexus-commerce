import { inWords, DomainError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { OVERRIDE_ISSUE, onlyOverridable, OverrideNeededError, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { businessDate } from '@nexus/factory-domain/core/time'
import { MAX_BASKETS_PER_ACT } from '@nexus/factory-domain/production/baskets/moves'
import { HAND_REFUSALS } from '@nexus/factory-domain/production/dispatch/hand'
import { PRODUCTION_DISPATCH_MANAGE } from '@nexus/factory-domain/production/dispatch/permissions'
import { SharedOutStoppedError, seenWithOf, sharePlan, type ShareBasket, type ShareGive } from '@nexus/factory-domain/production/dispatch/share-out'
import { openStretchOf, stretchesOf } from '@nexus/factory-domain/production/terminal/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { basketPlacesOf } from '../baskets/board-store'
import { basketNameOfCode } from '../baskets/name'
import { prefetchTrack } from '../history/track'
import { lockBundleScans, scanWorkOrderLock, type Reader } from '../scans/store'
import { readOperationRows } from '../terminal/store'
import { contextOf, knownSite, refuse, type DispatchContext } from './access'
import { DISPATCHED } from './assignments'
import { giveDays, givesToday } from './gives'
import { heldBack } from './held-back'
import { giveSteps } from './order-give'
import { ownTeamChecks } from './own-team'
import { lockDay, workerOf, type Reader as DispatchReader } from './store'
import { bundleFlows } from './world'

/**
 * Work shared out in ONE press (office and team leader; production.dispatch.manage): the office's Production › Now and › Teams, and the team
 * leader's phone.
 *
 *   POST /production/dispatch/give   { gives: [{ workerId, bundleIds }], passOn?, note?, override? }
 *        one person or several (all of one site), each with the baskets named, whatever step each stands at and whatever work order it is
 *        of: each is given at the step it stands at, through the give itself (./assignments.ts), all in ONE command with ONE history group.
 *        Its one Undo takes all of it back: POST /production/dispatch/give-groups/:groupId/undo (./order-give.ts).
 *
 * All or nothing (factory-domain production/dispatch/share-out, the rule): one basket that cannot go stops the press, and the 409 names each
 * such basket with why (`basket/<STOP>/<bundleId>`). That is asked INSIDE the command, under the day's lock and the basket's: two people
 * who share out at once never give one basket twice. A basket somebody has goes on to the new person only when `passOn` names it, and only from
 * the person the page showed (`passOn: [{ bundleId, workerId }]`; a bare id: whoever has it). A give of before midnight counts
 * while its night shift runs (./gives.ts giveDays).
 *
 * The warnings (a missing skill, another team's basket or person, work that runs) are said ALL at once, each with the person it is about
 * (`label`; in the office only where the site shows names): one reason passes only what was said, never a person nobody was told of. The
 * site's skills rule "warn" is one of them here (`override/OVERRIDE_REASON_NEEDED`), so the body has one `override` and no second reason.
 */

export interface ShareOutBody {
  readonly gives: readonly ShareGive[]
  readonly passOn?: readonly (string | { readonly bundleId: string; readonly workerId: string })[] | undefined
  readonly note?: string | undefined
  readonly override?: OverrideInput | undefined
}

/** The skills rule "warn" as a warning of this act. */
const SKILL_WARN = 'OVERRIDE_REASON_NEEDED'
/** The reason of a step that is asked only for its other warnings (never written: the press is refused). */
const PROBE = 'Asked for its other warnings.'

/** What the press may read before its command: the baskets named (inside the caller's wall), each person's own-team warnings, the history's facts. */
async function factsOf(caller: CommandCaller, context: DispatchContext, input: { readonly gives: readonly ShareGive[]; readonly siteId: string }) {
  const wanted = [...new Set(input.gives.flatMap((give) => give.bundleIds))]
  const baskets = await caller.withClient(async (db: Reader) => {
    const bundles = await db.bundle.findMany({ where: { id: { in: wanted }, status: 'ACTIVE' }, select: { id: true, code: true, siteId: true, workOrderId: true } })
    // A basket of another site, or one this session cannot see: the same answer as an unknown one.
    if (bundles.length !== wanted.length || bundles.some((bundle) => bundle.siteId !== input.siteId)) throw new NotFoundError('Basket not found.')
    return new Map(bundles.map((bundle) => [bundle.id, bundle]))
  })
  const teamChecks: CheckResult[][] = []
  for (const give of input.gives) teamChecks.push([...(await ownTeamChecks(caller, context, { bundleIds: give.bundleIds, personId: give.workerId }))])
  const track = await prefetchTrack(caller, { workOrderIds: [...new Set([...baskets.values()].map((basket) => basket.workOrderId))], bundleIds: wanted })
  return { baskets, teamChecks, track }
}

/** Where each basket stands NOW and who works on it, under its lock. */
async function standingOf(tools: CommandTools, tenantId: string, siteId: string, baskets: ReadonlyMap<string, { readonly id: string; readonly code: string; readonly workOrderId: string }>) {
  const db = tools.tx as unknown as Reader
  const ids = [...baskets.keys()].sort()
  const workOrderIds = [...new Set([...baskets.values()].map((basket) => basket.workOrderId))].sort()
  for (const workOrderId of workOrderIds) await scanWorkOrderLock(tools.tx, tenantId, workOrderId)
  for (const bundleId of ids) await lockBundleScans(tools.tx, tenantId, siteId, bundleId)
  const statuses = new Map((await tools.tx.workOrder.findMany({ where: { id: { in: workOrderIds } }, select: { id: true, status: true } })).map((row) => [row.id, row.status as string]))
  const places = await basketPlacesOf(db, ids)
  const flows = await bundleFlows(tools.tx as unknown as DispatchReader, workOrderIds)
  const standing = new Map<string, ShareBasket>()
  const working = new Map<string, string>()
  for (const bundleId of ids) {
    const basket = baskets.get(bundleId)!
    const operationId = places.get(bundleId)?.operationId ?? null
    standing.set(bundleId, { bundleId, workOrderId: basket.workOrderId, operationId, name: basketNameOfCode(basket.code), doneHere: operationId !== null && flows.reported(bundleId, operationId), live: DISPATCHED.includes(statuses.get(basket.workOrderId) ?? '') })
    if (operationId === null) continue
    const open = openStretchOf(stretchesOf(await readOperationRows(db, bundleId, operationId)))
    if (open?.workerId) working.set(bundleId, open.workerId)
  }
  return { standing, working }
}

/** The warnings a give was refused with; another error is thrown on. */
function warningsOf(error: unknown): readonly Issue[] {
  if (!(error instanceof DomainError)) throw error
  const issues = error.issues ?? []
  if (onlyOverridable(issues)) return issues
  const skill = issues.find((issue) => issue.path === `refusal/${SKILL_WARN}`)
  if (skill) return [{ path: `${OVERRIDE_ISSUE}${SKILL_WARN}`, message: skill.message, ...(skill.words ? { words: skill.words } : {}) }]
  throw error
}

/** POST /production/dispatch/give (see the file's head). */
export async function giveBaskets(caller: CommandCaller, body: ShareOutBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  const named = body.gives.flatMap((give) => give.bundleIds)
  if (new Set(named).size > MAX_BASKETS_PER_ACT) throw new ValidationError(`At most ${MAX_BASKETS_PER_ACT} baskets at once.`, [{ path: 'body/gives', ...inWords(`At most ${MAX_BASKETS_PER_ACT} baskets at once.`, `Al massimo ${MAX_BASKETS_PER_ACT} cesti alla volta.`) }])
  if (new Set(body.gives.map((give) => give.workerId)).size !== body.gives.length) throw new ValidationError('Each person stands once.', [{ path: 'body/gives', ...inWords('Each person stands once: put all their baskets in one list.', 'Ogni persona compare una sola volta: metti tutti i suoi cesti in un solo elenco.') }], 'Ogni persona compare una sola volta.')
  const people = await caller.withClient(async (db: Reader) => Promise.all(body.gives.map((give) => workerOf(db, give.workerId))))
  const siteId = people[0]?.siteId
  if (!siteId || people.some((person) => person?.siteId !== siteId) || (context.audience === 'floor' && siteId !== context.siteId)) throw new NotFoundError('Worker not found.')
  const site = await knownSite(caller, context, siteId, PRODUCTION_DISPATCH_MANAGE)
  const shown = context.audience === 'floor' || (await caller.withClient((db) => workerGatesFor(db, [site.id]))).at(site.id).open
  // Read before the command, said inside it (./held-back.ts): a repeat after a lost answer is answered by its first answer.
  const held = await heldBack(() => factsOf(caller, context, { gives: body.gives, siteId: site.id }))
  const skillReason = body.override?.codes.includes(SKILL_WARN) ? body.override.reason : undefined
  const codes = body.override?.codes.filter((code) => code !== SKILL_WARN) ?? []
  const passing = { overrideReason: skillReason, note: body.note, override: body.override && codes.length > 0 ? { ...body.override, codes } : undefined }
  const days = await giveDays(caller, site.id, serverClock.now())
  const groupId = newId()
  const { result } = await command(caller, { name: 'production.giveBaskets', idempotencyKey, input: body }, async (tools) => {
    const { baskets, teamChecks, track } = held()
    const today = businessDate(tools.now, site.timezone)
    await lockDay(tools.tx, context.tenantId, site.id, today)
    const { standing, working } = await standingOf(tools, context.tenantId, site.id, baskets)
    const plan = sharePlan({ gives: body.gives, baskets: standing, rows: await givesToday(tools.tx as unknown as Reader, site.id, days), working, passOn: seenWithOf(body.passOn) })
    if (plan.stops.length > 0) throw new SharedOutStoppedError(plan.stops)
    if (plan.gives.every((give) => give.steps.size === 0)) refuse(HAND_REFUSALS.NOTHING_TO_GIVE)
    const gives: { readonly workerId: string; readonly operationId: string; readonly bundleIds: string[]; readonly assignment: Awaited<ReturnType<typeof giveSteps>>[number]['assignment']; readonly backTo: string | null }[] = []
    const warnings: Issue[] = []
    for (const [index, give] of plan.gives.entries()) {
      let checks: readonly CheckResult[] = teamChecks[index]!
      for (const [operationId, bundleIds] of give.steps) {
        const step = (reason: string | undefined) => giveSteps(tools, { context, site, workerId: give.workerId, body: { ...passing, overrideReason: reason }, steps: new Map([[operationId, bundleIds]]), days, teamChecks: checks, track, groupId })
        const said = (error: unknown) => warnings.push(...warningsOf(error).map((issue) => ({ ...issue, ...(shown ? { label: people[index]!.displayName } : {}) })))
        // A warning is asked before its give writes anything: go on, so the person reads every warning of the press at once. A step whose
        // skills rule asks a reason says that first and stops: it is asked once more as if the reason was there, for what stands behind it.
        // Nothing of this stays: with one warning the whole press is refused below.
        try {
          gives.push(...(await step(passing.overrideReason)).map((one) => ({ workerId: give.workerId, ...one })))
        } catch (error) {
          said(error)
          if (warnings.at(-1)?.path === `${OVERRIDE_ISSUE}${SKILL_WARN}`) await step(PROBE).catch(said)
        }
        checks = [] // said with the person's first step
      }
    }
    if (warnings.length > 0) throw new ShareWarnedError(warnings)
    return { groupId, gives, already: [...plan.already] }
  })
  return result
}

/** 409: every warning of the press, each once for each person; nothing was given. */
class ShareWarnedError extends OverrideNeededError {
  override readonly issues: readonly Issue[]
  constructor(issues: readonly Issue[]) {
    super(issues.map((issue) => ({ code: issue.path.slice(OVERRIDE_ISSUE.length), words: issue.message, ...(issue.words ? { said: issue.words } : {}), overridable: true })))
    this.issues = issues.filter((issue, index) => issues.findIndex((one) => one.path === issue.path && one.message === issue.message && one.label === issue.label) === index)
  }
}

