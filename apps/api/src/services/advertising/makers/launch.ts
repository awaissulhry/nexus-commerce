/**
 * The start of new Amazon campaigns from a maker's page: the launch services as they are, with what a person may choose on a
 * page and nothing else. The route calls these, so three things hold for every maker of a screen, whatever its request says:
 *
 *   · the campaigns bid "down only" (ads-launch-guards.ts);
 *   · how they start is the person's own choice: at the lowest bid with the planned bids kept, at the planned bids, or paused;
 *   · the press is kept as one start (starts.ts), so it can be looked at, raised and taken back as one.
 */
import { isAdsMaker, isAdsStartAt, type AdsMaker, type AdsStartAt, type AdsStartPart } from '@nexus/shared/ads-makers'
import type { AdsActor } from '../ads-mutation.service.js'
import { SUPPRESSION_FLOOR_CENTS } from '../ads-bid-suppression.service.js'
import { campaignNamedInMarket, createCampaignLocal, createSbAdLocal, type NewCampaign, type NewSbAd } from '../ads-create.service.js'
import { downOnlyCampaigns, SCREEN_BIDDING } from '../ads-launch-guards.js'
import type { SpwLaunchBody } from '../ads-sp-wizard-launch.service.js'
import type { SingleLaunchBody } from '../ads-single-launch.service.js'
import type { LaunchResult } from '../launch-outcome.js'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { CannotLook, whatStands, type Standing } from './goes-on.js'
import { beginStart, cutStart, endStart, goalStarts, keptStart, letGo, START_PARTS, type CutStart } from './starts.js'

/** What a page adds to a launch body. A body without `startAt` starts at its planned bids, as every launch of a screen did. */
export interface MakerPress { maker?: unknown; startAt?: unknown; key?: string | null }
const atOf = (p: MakerPress): AdsStartAt => (isAdsStartAt(p.startAt) ? p.startAt : 'full')
const makerOr = (p: MakerPress, other: AdsMaker): AdsMaker => (isAdsMaker(p.maker) ? p.maker : other)
const bornAt = (at: AdsStartAt, by: AdsActor) => (at === 'low' ? { bornSuppressed: { floorCents: SUPPRESSION_FLOOR_CENTS, by } } : at === 'paused' ? { startPaused: true } : {})
const asinsOf = (products: SpwLaunchBody['products']): string[] => [...new Set((products ?? []).flatMap((p) => (p?.asin ? [p.asin] : [])))].slice(0, 200)

/** What goes on with a start whose server ended (makers/goes-on.ts): its record, and what stands of it. */
interface GoesOn { id: string; stands: Standing }
type Answer = { status: number; body: Record<string, unknown> }
const RUNS: Answer = { status: 409, body: { ok: false, sure: false, error: 'This start is being made right now. Wait for it: “Started before” says how far it is.' } }
const day = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ')

/**
 * The start that is still open for these campaigns, when its server ended in the middle: the launch then goes on with it, and
 * makes only what is missing. `work` gets nothing when there is none.
 */
async function goingOn(cut: CutStart | 'runs' | null, names: readonly string[], work: (on?: GoesOn) => Promise<Answer>): Promise<Answer> {
  if (cut === 'runs') return RUNS
  if (!cut) return work()
  let stands: Standing
  try { stands = await whatStands({ market: cut.market, names, ids: cut.ids, since: cut.since, making: cut.making }) } catch (e) {
    await letGo(cut.id)
    if (e instanceof CannotLook) return { status: 502, body: { ok: false, sure: false, startId: cut.id, error: e.message } }
    throw e
  }
  const out = await work({ id: cut.id, stands })
  // It was refused before anything was sent (a bid out of range, say): what stands still stands, and its record stays open for it.
  if (out.status >= 400) return { ...out, body: { ...out.body, startId: cut.id, ...(stands.byName.size ? { sure: false } : {}) } }
  return out
}
/** The look before the press: what stands of a start that was cut off is no "name taken", and the look says that the press goes on with it. */
async function lookOn(cut: CutStart | 'runs' | null, names: readonly string[], look: (stands?: Standing) => Promise<Answer>): Promise<Answer> {
  if (!cut || cut === 'runs') return look()
  const stands = await whatStands({ market: cut.market, names, ids: cut.ids, since: cut.since, making: cut.making, look: false })
  const out = await look(stands), checks = out.body.checks as { warnings?: string[] } | undefined, there = stands.byName.size
  if (checks) checks.warnings = [`Nexus ended in the middle of this start (${day(cut.since)}): ${there} of ${names.length} ${names.length === 1 ? 'campaign' : 'campaigns'} ${there === 1 ? 'stands' : 'stand'}. This press goes on with it and makes only what is missing.`, ...(checks.warnings ?? [])]
  return out
}

/** A word that is no way to start is refused: it never means the planned bids. A request without one starts as the launches of a screen always did. */
const startRefusal = (v: unknown, goal = false): string | null => (v === undefined || (isAdsStartAt(v) && !(goal && v === 'paused')) ? null
  : goal ? 'A goal starts with very low bids (“low”) or with its own bids (“full”). Nothing was built.' : 'Nexus does not know this way to start. It is “low”, “full” or “paused”. Nothing was built.')
/**
 * An amount a page sends is a person's: an empty one, zero, or one that is no number is refused, and never becomes a number of
 * Nexus. A request without the field at all is refused when it comes from a page (`maker`); an older caller keeps its default.
 */
const missing = (v: unknown, page: boolean): boolean => (v === undefined ? page : v === null || v === '' || !Number(v))
const notANumber = (v: unknown): boolean => v != null && missing(v, false)
function wizardAmounts(body: SpwLaunchBody & MakerPress): string[] {
  const page = body.maker !== undefined
  return (body.campaigns ?? []).filter((c) => c?.name).flatMap((c) => [
    ...(missing(c.budgetEur, page) ? [`“${c.name}”: type what it may spend a day.`] : []),
    ...(missing(c.bidEur, page) || (c.autoGroups ?? []).some((g) => notANumber(g?.bidEur)) || (c.keywords ?? []).some((k) => typeof k === 'object' && notANumber(k?.bidEur)) ? [`“${c.name}”: a bid is empty, or no number.`] : []),
  ])
}
const singleAmounts = (b: SingleLaunchBody & MakerPress): string[] => (b.name?.trim() ? [
  ...(missing(b.budgetEur, b.maker !== undefined) ? ['Type what the campaign may spend a day.'] : []),
  ...(missing(b.defaultBidEur, b.maker !== undefined) || (b.keywords ?? []).some((k) => notANumber(k?.bidEur)) ? ['A bid is empty, or no number.'] : []),
] : [])
/** What the request itself lacks: said first in the look, and refused before anything is written down or sent. */
async function withRefusals(own: readonly (string | null)[], dry: boolean | undefined, work: () => Promise<Answer>): Promise<Answer> {
  const no = own.filter((x): x is string => !!x)
  if (!no.length) return work()
  if (!dry) return { status: 400, body: { ok: false, sure: true, error: no.join(' '), refusals: no, warnings: [] } }
  const out = await work(), checks = out.body.checks as { refusals?: string[] } | undefined
  if (checks) checks.refusals = [...no, ...(checks.refusals ?? [])]
  return out
}

const namesOf = (body: SpwLaunchBody) => (body.campaigns ?? []).flatMap((c) => (c?.name ? [c.name] : []))
export const launchCampaigns = (sent: SpwLaunchBody & MakerPress, actor: AdsActor, key: string | null, open?: CutStart): Promise<Answer> =>
  withRefusals([startRefusal(sent.startAt), ...wizardAmounts(sent)], sent.dryRun, () => wizard(sent, actor, key, open))
async function wizard(sent: SpwLaunchBody & MakerPress, actor: AdsActor, key: string | null, open?: CutStart): Promise<Answer> {
  const { spWizardLaunch } = await import('../ads-sp-wizard-launch.service.js')
  const { maker: _maker, startAt: _startAt, key: _key, ...plain } = sent
  const body = downOnlyCampaigns(plain) as SpwLaunchBody, names = namesOf(body), market = String(body.market ?? '').trim(), press = { key, market, names, kind: 'wizard' as const }
  if (body.dryRun) return lookOn(names.length ? await cutStart(press, false) : null, names, (stands) => spWizardLaunch(body, actor, stands ? { stands } : {}))
  if (!names.length) return spWizardLaunch(body, actor)
  const cut = open ?? await cutStart(press, true), at = cut && cut !== 'runs' ? cut.startAt : atOf(sent)
  return goingOn(cut, names, (on) => keptStart(
    { maker: makerOr(sent, 'super-wizard'), name: body.productGroupName?.trim() || names[0]!, market, startAt: at, actor, asked: names.length, asins: asinsOf(body.products), key, launch: { kind: 'wizard', names, body: sent as Record<string, unknown> } },
    (moved) => spWizardLaunch(body, actor, { ...bornAt(at, actor), ...(on ? { stands: on.stands } : {}), onProgress: (p) => moved({ done: p.done, total: p.total, campaign: p.campaign, campaignIds: p.campaignIds }) }), on?.id,
  ))
}

export const launchSingle = (sent: SingleLaunchBody & MakerPress, actor: AdsActor, key: string | null, open?: CutStart): Promise<Answer> =>
  withRefusals([startRefusal(sent.startAt), ...singleAmounts(sent)], sent.dryRun, () => alone(sent, actor, key, open))
async function alone(sent: SingleLaunchBody & MakerPress, actor: AdsActor, key: string | null, open?: CutStart): Promise<Answer> {
  const { singleLaunch } = await import('../ads-single-launch.service.js')
  const { maker: _maker, startAt: _startAt, key: _key, ...plain } = sent
  // `down` is this body's word for the strategy of `SCREEN_BIDDING`.
  const body: SingleLaunchBody = { ...plain, biddingStrategy: 'down' }, names = body.name?.trim() ? [body.name.trim()] : [], market = String(body.market ?? '').trim(), press = { key, market, names, kind: 'single' as const }
  // CC-7 — a screen launch puts its new campaign on the live-write allowlist at birth, as the other makers do; Claude's
  // create-ad-campaign (the same service) still creates it off the list.
  if (body.dryRun || !names.length) return lookOn(names.length ? await cutStart(press, false) : null, names, (stands) => singleLaunch(body, actor, { allowlistAtBirth: true, ...(stands ? { stands } : {}) }))
  const cut = open ?? await cutStart(press, true), at = cut && cut !== 'runs' ? cut.startAt : atOf(sent)
  return goingOn(cut, names, (on) => keptStart(
    { maker: makerOr(sent, 'single'), name: names[0]!, market, startAt: at, actor, asked: 1, asins: asinsOf(body.products), key, launch: { kind: 'single', names, body: sent as Record<string, unknown> } },
    // Its one campaign is what it was making when it was cut off.
    async (moved) => { await moved({ done: 0, total: 1, campaign: names[0]! }); return singleLaunch(body, actor, { allowlistAtBirth: true, ...bornAt(at, actor), ...(on ? { stands: on.stands } : {}) }) }, on?.id,
  ))
}

/** "Finish it" in "Started before": the same request again, for the start that was cut off. */
export async function finishStart(id: string, actor: AdsActor): Promise<Answer> {
  const cut = await cutStart({ id }, true)
  if (cut === 'runs') return RUNS
  if (!cut) return { status: 409, body: { ok: false, error: 'Nothing is missing here.' } }
  if (cut.launch.kind === 'goal') {
    try { const out = await launchGoal(cut.launch.goalId, actor, cut.startAt, cut); return { status: 200, body: { ...out, ok: out.launch.ok } } } catch (e) {
      const { MaterializeError } = await import('../ai-goal-materialize.service.js')
      if (e instanceof MaterializeError) return { status: e.statusCode, body: { ok: false, error: e.message, sure: false, startId: id } }
      throw e
    }
  }
  return cut.launch.kind === 'single' ? launchSingle(cut.launch.body as SingleLaunchBody, actor, null, cut) : launchCampaigns(cut.launch.body as SpwLaunchBody, actor, null, cut)
}

/**
 * The campaign itself, made alone: Sponsored Brands and Display are made piece by piece from their page (campaign, ad group,
 * ad, targets, each a keyed write of its own). With `start`, the press is kept with the parts it will need, all but the
 * campaign waiting, and the answer names the record; the page then says what became of each part.
 *
 * A look before it (`dryRun`) answers `checks` as the other launches do, and what Amazon would get: the name, the brand and,
 * for Sponsored Brands, the banner (`start.creative`), so nothing is begun that cannot be finished.
 */
export async function createFirstPart(sent: Record<string, unknown>, actor: AdsActor, key: string | null) {
  const { start, ...plain } = sent
  const input = { ...plain, biddingStrategy: SCREEN_BIDDING, userId: actor } as unknown as NewCampaign
  const press = (start && typeof start === 'object' ? start : null) as { maker?: unknown; parts?: unknown; creative?: unknown } | null
  if (input.dryRun && press) return firstPartLook(input, press.creative)
  const out = await createCampaignLocal(input)
  if (input.dryRun || !press || !isAdsMaker(press.maker) || !out.externalCampaignId) return out
  const parts = START_PARTS.safeParse([{ part: 'Campaign', state: 'made', why: null }, ...(Array.isArray(press.parts) ? press.parts : [])])
  const id = await beginStart({ maker: press.maker, name: input.name, market: input.marketplace, startAt: input.startEnabled ? 'full' : 'paused', actor, asked: 1, key })
  await endStart(id, { campaignIds: [out.id], arrived: 1, asked: 1, ...(parts.success ? { parts: parts.data as AdsStartPart[], problems: parts.data.length > 1 ? ['Its other parts are being made'] : [] } : {}) })
  return id ? { ...out, startId: id } : out
}

async function firstPartLook(input: NewCampaign, creative: unknown) {
  const refusals: string[] = [], letters: unknown[] = [], market = input.marketplace
  const taken = await campaignNamedInMarket(market, input.name)
  if (taken) refusals.push(`${market} already has a campaign named "${taken.name}"`)
  try { letters.push((await createCampaignLocal(input)).dryRun) } catch (e) {
    const why = (e as Error).message
    refusals.push(/brandEntityId/.test(why) ? `No Sponsored Brands campaign in ${market} yet, so Nexus does not know your brand there: make the first one at Amazon` : why)
  }
  if (input.type === 'SB' && creative && typeof creative === 'object') {
    const look = await createSbAdLocal({ ...(creative as NewSbAd), adGroupId: undefined, marketplace: market, dryRun: true })
    refusals.push(...(look.problems ?? []))
    if (look.wouldSend) letters.push(look.wouldSend)
  }
  return { mode: 'dry-run' as const, dryRun: true, checks: { refusals, warnings: [] }, letters }
}

/**
 * The campaigns of an AI goal. The goal keeps what it made itself; its press stands beside the others in "Started before", written
 * down before anything is sent. A goal whose server ended in the middle holds its claim and has no plan yet: the next press, or
 * "Finish it", goes on with what is missing.
 */
export async function launchGoal(goalId: string, userId: string | undefined, startAt?: unknown, open?: CutStart) {
  let runs = false
  try { return await startGoal(goalId, userId, startAt, open, () => { runs = true }) } catch (e) {
    const { MaterializeError } = await import('../ai-goal-materialize.service.js')
    if (runs || e instanceof MaterializeError) throw e
    // It broke off while Nexus only looked at what is there: this press made nothing, whatever stands from before.
    logger.error('[AIAD] a goal could not be read for its start', { goalId, error: (e as Error).message })
    throw new MaterializeError('Nexus could not read this goal, so this press built nothing. Try again in a minute.', 500)
  }
}
/** `runs`: from here it is made, so an error can leave something behind. */
async function startGoal(goalId: string, userId: string | undefined, startAt: unknown, open: CutStart | undefined, runs: () => void) {
  const { materializeProductGoal, goalCampaignNames, MaterializeError } = await import('../ai-goal-materialize.service.js')
  const by = (userId ?? 'user:anonymous') as AdsActor, unknown = startRefusal(startAt, true)
  if (unknown) throw new MaterializeError(unknown, 400)
  const goal = await prisma.adProductGoal.findUnique({ where: { id: goalId } })
  if (!goal || goal.status === 'ARCHIVED') return materializeProductGoal(goalId, userId) // says why not
  const names = goalCampaignNames(goal), market = goal.marketplace ?? ''
  const cut = open ?? (goal.materializedAt && !goal.planId ? await cutStart({ key: null, market, names, kind: 'goal' }, true) ?? await leftGoal(goal, names, market) : null)
  if (cut === 'runs') throw Object.assign(new MaterializeError('This goal is being started right now. Wait for it: “Started before” says how far it is.', 409), { sure: false })
  // A goal without an open record was taken over by its mark (leftGoal). When it cannot go on now, the mark of before comes back, or the next press would wait for half an hour.
  const asBefore = () => prisma.adProductGoal.updateMany({ where: { id: goalId, planId: null }, data: { materializedAt: goal.materializedAt } })
  let stands: Standing | undefined
  if (cut) {
    try { stands = await whatStands({ market, names, ids: cut.ids, since: cut.since, making: cut.making }) } catch (e) { await (cut.id ? letGo(cut.id) : asBefore()); if (e instanceof CannotLook) throw Object.assign(new MaterializeError(e.message, 502), { sure: false }); throw e }
    // Nothing of it was made: its claim goes, and it starts as new.
    if (!stands.byName.size && !stands.atShop.size) { await prisma.adProductGoal.updateMany({ where: { id: goalId, planId: null }, data: { materializedAt: null } }); stands = undefined }
  }
  const at = cut?.id ? cut.startAt : startAt === 'low' ? 'low' : 'full'
  runs()
  const out = await keptStart<Answer & { result?: Awaited<ReturnType<typeof materializeProductGoal>>; refused?: Error }>(
    { maker: 'ai-goal', name: goal.name, market, startAt: at, actor: by, asked: names.length, launch: { kind: 'goal', names, goalId } },
    async (moved) => {
      const made = (launch?: LaunchResult) => ({ launch, created: (launch?.campaigns ?? []).flatMap((c) => (c.campaignId ? [{ campaignId: c.campaignId, externalCampaignId: c.externalCampaignId }] : [])) }) as Record<string, unknown>
      try {
        const result = await materializeProductGoal(goalId, userId, { ...(at === 'low' ? { bornSuppressed: { floorCents: SUPPRESSION_FLOOR_CENTS, by } } : {}), nameAsMade: true, onCampaign: moved, ...(stands ? { stands } : {}) })
        return { status: 200, body: made(result.launch), result }
      } catch (e) {
        if (e instanceof MaterializeError) return { status: e.statusCode, body: made(e.launch), refused: e }
        throw e
      }
    }, cut?.id || undefined,
  )
  if (!out.result) { if (stands && cut && !cut.id) await asBefore(); throw out.refused }
  return typeof out.body.startId === 'string' ? { ...out.result, startId: out.body.startId } : out.result
}
/**
 * A goal whose start broke off with an error: it goes on at once. One that was cut off before a start was written down for it, or by another caller: after
 * half an hour nobody makes it any more. Of two presses at the same moment one goes on with it, and the other hears that it runs.
 */
async function leftGoal(goal: { id: string; materializedAt: Date | null; campaignIds: unknown }, names: string[], market: string): Promise<CutStart | 'runs' | null> {
  if (!goal.materializedAt) return null
  const { first, broke } = await goalStarts(goal.id, market, goal.materializedAt)
  if (!broke && Date.now() - goal.materializedAt.getTime() < 30 * 60_000) return null
  if ((await prisma.adProductGoal.updateMany({ where: { id: goal.id, planId: null, materializedAt: goal.materializedAt }, data: { materializedAt: new Date() } })).count !== 1) return 'runs'
  const ids = (Array.isArray(goal.campaignIds) ? goal.campaignIds : []).flatMap((c) => (typeof (c as { id?: unknown })?.id === 'string' ? [(c as { id: string }).id] : []))
  return { id: '', since: first ?? goal.materializedAt, market, startAt: 'low', ids, making: names[ids.length] ?? null, launch: { kind: 'goal', names, goalId: goal.id } }
}
