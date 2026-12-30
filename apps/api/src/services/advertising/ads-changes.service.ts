/**
 * HX.4 — the unified change feed.
 *
 * Ten surfaces read five tables and each picks a different subset, so "what changed" has no single
 * answer today. This is that answer: one row shape over every recorded write, with the two facts
 * that matter kept apart — what we INTENDED (the field change) and whether Amazon TOOK it (delivery).
 *
 * WHAT IS AND ISN'T IN THE FEED
 *  · `CampaignBidHistory` is the SPINE. Every value change lands there: one row per field, with the
 *    actor and reason.
 *  · `AdvertisingActionLog` contributes only operations that produced NO field rows — creates,
 *    deletes, portfolio ops, operator annotations. The queued write path writes to BOTH tables (N
 *    field rows + 1 operation row), so emitting both unfiltered would double-count every bid change.
 *    Deduped by proximity rather than by a hand-maintained actionType allowlist — see dedupe().
 *  · `AdMutation` is joined for delivery state, never emitted as its own row.
 *  · `AutomationRuleExecution` is deliberately EXCLUDED. A rule firing is a different grain from a
 *    field change ("did the rule run and what did it match" vs "what value moved"), and mixing
 *    grains makes a feed you cannot read. Rule-caused changes still appear — carried by their actor,
 *    which resolves to origin.kind === 'rule'.
 */

import prisma from '../../db.js'
import { LIMIT_PAUSE_ACTOR } from './limit-pause.js'
import { logger } from '../../utils/logger.js'
import { STOPPED_PLACES, type StoppedNote } from './stop-writes.js'
import { GIVE_BACK_NOT_UNDONE, isGiveBackLog, rollbackWindowMsFor, rollbackWindowLabel } from './rollback.service.js'
import { notTakenBack } from './take-back-end.js'
import { isNormalEdit, notedChange } from './take-back-hour.js'

export type ChangeSource = 'automation' | 'operator' | 'system' | 'external'
export interface ChangeOrigin { kind: 'schedule' | 'plan' | 'rule' | 'job' | 'manual' | 'unknown'; id: string | null; name: string }

export interface ChangeRow {
  id: string
  at: Date
  actor: string | null
  source: ChangeSource
  origin: ChangeOrigin
  entity: { type: string; id: string; name: string | null }
  /** The campaign this change belongs to, when one is resolvable. A bid change is on an
   *  AD_TARGET, but an operator reads it as "which campaign moved". */
  campaign: { id: string; name: string | null } | null
  /** CM-32 — the campaign's market, so a screen prints its money in that market's currency. Null when unknown. */
  marketplace?: string | null
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string | null
  /**
   * ADX G6 — WHY the change happened, from AdvertisingActionLog.evidence (A2).
   *
   * `reason` is prose an engine wrote for a human; this is the numbers behind it —
   * metric, observed, threshold, windowDays, sampleSize, targetKey. The pair is what
   * makes "why did this bid move" answerable without reading code.
   *
   * null on every historical row and on any writer that has not been taught to emit
   * it yet, which is most of them. Absent evidence is normal, not an error.
   */
  evidence: Record<string, unknown> | null
  delivery: { state: string; attempts: number; lastError: string | null } | null
  /** The line of the queue it waits in: a change that has not left can be stopped by it (POST /advertising/mutations/stop). */
  queueId?: string
  /** Somebody stopped it before it was sent: who (`user:<id>`; null: Nexus itself), and when. It was never made. */
  stopped?: StoppedNote
  /** It ended in Nexus, and that is all of it: the shop has this number already, so there is no word about its delivery. */
  nexusOnly?: true
  undoable: boolean
  /**
   * ACR.4.3 — the AdvertisingActionLog id `POST /advertising/changes/:id/undo` needs.
   *
   * A CampaignBidHistory row has no such id of its own, so an undoable field row carries the id
   * of the operation row it was paired with. Null when there is nothing to undo — the UI must
   * key the button on this, not on `undoable` alone, or it has nowhere to send the request.
   */
  undoActionLogId: string | null
  /** Why this row cannot be undone, when it cannot. Absent on undoable rows. */
  undoBlockedReason?: string
}

/** The budget-pool cron's actor before R2; its rows keep it. */
const LEGACY_BUDGET_POOL_ACTOR = 'user:cron-budget-pool'

/**
 * The actor string is the ONLY reliable signal for who caused a change, and reading it correctly is
 * the fix for a real defect: `ads-events.service.listEvents` derives source from which COLUMN is
 * populated (`executionId ? automation : userId ? operator : system`), but the mutation path stores
 * automation actors in `userId` — so every automated write was reported as an operator action.
 *
 * Pure, and unit-tested, because every row in the feed is classified by it.
 */
export function parseActor(actor: string | null | undefined): { source: ChangeSource; origin: ChangeOrigin } {
  /**
   * R2 (MCP full control, part 06 gap 11) — rows written before the actor fix keep their old strings and must read
   * as the same writer as its new rows (`ads-actor.ts`):
   *   · `automation:automation:<x>` — auto-bid, `bid_to_target_acos` and `retail_guard` rules, autopilot plans
   *   · `user:cron-budget-pool` — the budget-pool cron, which a person-shaped actor made read as an operator
   */
  if (actor === LEGACY_BUDGET_POOL_ACTOR) actor = 'automation:budget-pool-rebalance'
  while (actor?.startsWith('automation:automation:')) actor = actor.slice('automation:'.length)
  if (!actor || actor === 'system') {
    return { source: 'system', origin: { kind: 'unknown', id: null, name: 'System' } }
  }
  if (actor.startsWith('external:')) {
    return { source: 'external', origin: { kind: 'unknown', id: null, name: actor.slice(9) || 'External' } }
  }
  if (!actor.startsWith('automation:')) {
    // Anything else is a human: 'user:<id>' from the console, or a bare id from older call sites.
    const id = actor.startsWith('user:') ? actor.slice(5) : actor
    return { source: 'operator', origin: { kind: 'manual', id, name: id } }
  }
  const rest = actor.slice('automation:'.length)
  // Ordered longest-prefix-first: 'rank-defend-' must be tested before any shorter 'rank-' prefix.
  const typed: Array<[string, ChangeOrigin['kind']]> = [
    ['rank-defend-', 'schedule'],
    ['rank-plan-', 'plan'],
    /**
     * 🔴 BSP-P3 (2026-08-21) — a budget schedule was an ANONYMOUS JOB in the change feed.
     *
     * `ad-budget-schedule.job.ts` and the pause/delete restore in `advertising.routes.ts` both
     * write `automation:budget-schedule-<cuid>`. With no entry here it fell through to
     * `kind:'job', id:null` — and because the **id was dropped**, `originId` could never target a
     * budget schedule, so a schedule could not be linked to its own changes and its writes showed
     * as an anonymous job named by a raw cuid. Dayparting (`rank-defend-`) has been first-class
     * since RC2. Same shape as the SG.0 bare-cuid fix below.
     *
     * It must sit before the bare-cuid branch, and it cannot collide with `rule-`/`rank-*`.
     */
    ['budget-schedule-', 'schedule'],
    ['rule-', 'rule'],
  ]
  for (const [prefix, kind] of typed) {
    if (rest.startsWith(prefix)) {
      const id = rest.slice(prefix.length)
      // `name` is a placeholder until resolveOrigins() swaps in the real one; showing the id is
      // better than showing nothing if resolution fails.
      return { source: 'automation', origin: { kind, id: id || null, name: id || kind } }
    }
  }
  /**
   * 🔴 SG.0 — the RULE actor carries NO prefix. `RULE_ACTOR` (automation-action-handlers.ts)
   * writes `automation:<ruleId>` — a bare cuid — while this parser only recognised
   * `automation:rule-<id>`, so every rule write (including every operator-approved suggestion
   * apply) fell through to `kind:'job'` and rendered as an anonymous job named by a raw cuid.
   * A bare cuid after `automation:` is therefore treated as a rule id; resolveOrigins() DEMOTES
   * it back to 'job' when no such rule exists, so a non-rule actor that happens to look like a
   * cuid cannot be mislabelled for long. The written actor string itself must NOT change —
   * `maxWritesPerDay` counting and the B4 measurements key on it exactly.
   */
  if (/^c[a-z0-9]{20,}$/.test(rest)) {
    return { source: 'automation', origin: { kind: 'rule', id: rest, name: rest } }
  }
  // Standing jobs with no per-instance id: autopilot, ads-write-reconcile, tos-optimizer.
  return { source: 'automation', origin: { kind: 'job', id: null, name: rest.replace(/-/g, ' ') } }
}

/**
 * The other way round: every actor string that `parseActor` reads as this one rule, schedule, plan or person. So the feed of one
 * of them is a search of its own and not a cut out of the newest rows of the whole account, where a busy day pushed its older
 * changes, and their undo, out of sight. null: no such list, the rows are cut afterwards.
 */
export function actorsOfOrigin(kind: ChangeOrigin['kind'] | undefined, id: string | undefined): string[] | null {
  if (!kind || !id) return null
  const own = kind === 'rule' ? [id, `rule-${id}`] : kind === 'schedule' ? [`rank-defend-${id}`, `budget-schedule-${id}`] : kind === 'plan' ? [`rank-plan-${id}`] : []
  if (kind === 'manual') return [id, `user:${id}`]
  return own.length ? own.flatMap((x) => [`automation:${x}`, `automation:automation:${x}`]) : null
}

/**
 * Swap placeholder origin names for real ones: a schedule's name, a plan's marketplace, a rule's
 * name. This is what turns "automation:rank-defend-clx9f2..." into "IT AIREON" — the difference
 * between a log an operator can read and one they cannot.
 */
async function resolveOrigins(rows: ChangeRow[]): Promise<void> {
  const scheduleIds = new Set<string>(), planIds = new Set<string>(), ruleIds = new Set<string>(), peopleIds = new Set<string>()
  for (const r of rows) {
    if (!r.origin.id) continue
    if (r.origin.kind === 'schedule') scheduleIds.add(r.origin.id)
    else if (r.origin.kind === 'plan') planIds.add(r.origin.id)
    else if (r.origin.kind === 'rule') ruleIds.add(r.origin.id)
    else if (r.origin.kind === 'manual') peopleIds.add(r.origin.id)
  }
  const [scheds, budgetScheds, plans, rules, people] = await Promise.all([
    scheduleIds.size
      // The actor carries the AdSchedule id, but the operator thinks in named GROUPS — so resolve
      // through to the group's name and fall back to the per-campaign row's name if it has none.
      ? prisma.adSchedule.findMany({ where: { id: { in: [...scheduleIds] } }, select: { id: true, name: true, group: { select: { name: true } } } })
      : Promise.resolve([]),
    // BSP-P3 — `kind:'schedule'` now covers TWO stores: dayparting's `AdSchedule` and this tab's
    // `BudgetSchedule`. They are disjoint id spaces, so one lookup each and first match wins.
    scheduleIds.size
      ? prisma.budgetSchedule.findMany({ where: { id: { in: [...scheduleIds] } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    planIds.size ? prisma.productRankPlan.findMany({ where: { id: { in: [...planIds] } }, select: { id: true, parentAsin: true, marketplace: true } }) : Promise.resolve([]),
    ruleIds.size ? prisma.automationRule.findMany({ where: { id: { in: [...ruleIds] } }, select: { id: true, name: true } }) : Promise.resolve([]),
    peopleIds.size ? prisma.userProfile.findMany({ where: { id: { in: [...peopleIds] } }, select: { id: true, displayName: true, email: true } }) : Promise.resolve([]),
  ])
  const sName = new Map<string, string>([
    ...budgetScheds.map((s) => [s.id, s.name] as [string, string]),
    ...scheds.map((s) => [s.id, s.group?.name ?? s.name] as [string, string]),
  ])
  const pName = new Map(plans.map((p) => [p.id, `${p.parentAsin ?? 'family'} · ${p.marketplace}`]))
  const rName = new Map(rules.map((r) => [r.id, r.name]))
  const who = new Map(people.map((p) => [p.id, p.displayName || p.email]))
  for (const r of rows) {
    if (!r.origin.id) continue
    // A person is their name. Nobody wrote it down, or the account is gone: still a person, never a "deleted" one.
    if (r.origin.kind === 'manual') { r.origin.name = who.get(r.origin.id) || 'A person'; continue }
    const hit = r.origin.kind === 'schedule' ? sName.get(r.origin.id)
      : r.origin.kind === 'plan' ? pName.get(r.origin.id)
        : r.origin.kind === 'rule' ? rName.get(r.origin.id) : undefined
    // SG.0 — a bare-cuid actor was classified 'rule' on shape alone (parseActor). When no such
    // rule exists it was never a rule: demote to an anonymous job rather than claiming a
    // deleted rule. Only the PREFIXED form (`automation:rule-<id>`) asserts rule-ness strongly
    // enough to say "(deleted)" — but the prefixed and bare forms are indistinguishable here,
    // so the honest fallback for a missing rule id is the job label.
    if (r.origin.kind === 'rule' && hit == null) {
      r.origin.kind = 'job'
      r.origin.name = r.origin.id
      continue
    }
    // A deleted schedule leaves its history behind on purpose — say so rather than showing a cuid.
    r.origin.name = hit ?? `${r.origin.kind} (deleted)`
  }
}

/**
 * Drop the operation rows that merely summarise field rows we already have.
 *
 * Proximity-based, NOT an actionType allowlist: the queued path writes its operation row and its
 * field rows in the same call, so an operation row with any field row on the same entity within a
 * few seconds is that operation's header. A list of "action types that also write bid history"
 * would need updating every time a write path is added, and would silently double-count when
 * somebody forgot.
 */
const DEDUPE_WINDOW_MS = 10_000

const stoppedNote = (evidence: unknown): StoppedNote | null => (evidence as { stopped?: StoppedNote } | null)?.stopped ?? null
/** The values of a log row by the names the feed gives a field. What a bid remembers of itself is no change of its own. */
const FIELD_OF: Readonly<Record<string, string | null>> = { bidCents: 'bid', defaultBidCents: 'defaultBid', suppressedFromBidCents: null, baseBidFromCents: null, normalBidCents: null, lowNowCents: null, gaveBack: null, keptPaused: null }
/**
 * The log rows that can belong to one asked field: its own write, and the note of one that was stopped. Without this the rows
 * of every other writer fill the feed first, and a week of day budgets shows only its last hours. null: all of them, as before.
 */
export function opsOfField(field: string | undefined): string[] | null {
  if (field === 'dailyBudget') return ['AD_BUDGET_UPDATE']
  if (field === 'bid') return ['AD_BID_UPDATE']
  return field && /^PLACEMENT_(TOP|REST_OF_SEARCH|PRODUCT_PAGE)$/.test(field) ? ['update_placement_bidding', STOPPED_PLACES] : null
}
/** The line (one for each field) of a change that somebody stopped before it was sent. */
function stoppedChange(o: { id: string; createdAt: Date; entityType: string; entityId: string; userId: string | null; payloadBefore: unknown; payloadAfter: unknown; evidence: unknown }, only: string | undefined): ChangeRow[] {
  const stopped = stoppedNote(o.evidence)
  if (!stopped) return []
  const before = (o.payloadBefore ?? {}) as Record<string, unknown>, after = (o.payloadAfter ?? {}) as Record<string, unknown>
  const text = (v: unknown) => (v == null ? null : String(v))
  const { source, origin } = parseActor(o.userId)
  return Object.keys(after).flatMap((key) => {
    const field = key in FIELD_OF ? FIELD_OF[key] : key
    if (!field || text(before[key]) === text(after[key]) || (only && only !== field)) return []
    return [{
      id: `a:${o.id}:${field}`, at: o.createdAt, actor: o.userId, source, origin, entity: { type: o.entityType, id: o.entityId, name: null }, campaign: o.entityType === 'CAMPAIGN' ? { id: o.entityId, name: null } : null,
      field, oldValue: text(before[key]), newValue: text(after[key]), reason: stopped.why ?? 'stopped before it was sent', evidence: null, stopped,
      delivery: { state: 'CANCELLED', attempts: 0, lastError: null }, undoable: false, undoActionLogId: null, undoBlockedReason: 'This change never reached Amazon, so there is nothing to reverse.',
    }]
  })
}

/**
 * The line of a bid that a person set to the number that was in force already: only the normal bid moved, so the bid history has no line of it
 * (ads-mutation.service.ts saveNormal). It says from which normal bid to which.
 */
function normalChange(o: { id: string; createdAt: Date; entityType: string; entityId: string; userId: string | null; rolledBackAt: Date | null; payloadBefore: unknown; payloadAfter: unknown }, only: string | undefined, now: number): ChangeRow[] {
  const c = notedChange(o, false), field = o.entityType === 'AD_GROUP' ? 'defaultBid' : 'bid'
  if (!c || (only && only !== field)) return []
  const { source, origin } = parseActor(o.userId), no = o.rolledBackAt ? 'Already undone.' : o.entityType === 'AD_GROUP' ? 'Undo is not offered for this kind of change.' : now - o.createdAt.getTime() >= rollbackWindowMsFor('AD_BID_UPDATE') ? `Older than the ${rollbackWindowLabel('AD_BID_UPDATE')} undo window for this kind of change.` : null
  return [{
    id: `a:${o.id}:${field}`, at: o.createdAt, actor: o.userId, source, origin, entity: { type: o.entityType, id: o.entityId, name: null }, campaign: null, field, oldValue: String(c.was), newValue: String(c.set),
    reason: 'In force already: it is the normal bid now', evidence: null, delivery: null, nexusOnly: true, undoable: !no, undoActionLogId: no ? null : o.id, ...(no ? { undoBlockedReason: no } : {}),
  }]
}

function dedupe(operations: ChangeRow[], fields: ChangeRow[]): ChangeRow[] {
  if (!operations.length || !fields.length) return operations
  const byEntity = new Map<string, ChangeRow[]>()
  for (const f of fields) {
    const arr = byEntity.get(f.entity.id) ?? []
    arr.push(f)
    byEntity.set(f.entity.id, arr)
  }
  return operations.filter((op) => {
    const rows = byEntity.get(op.entity.id)
    if (!rows) return true
    const t = op.at.getTime()
    const covered = rows.filter((f) => Math.abs(f.at.getTime() - t) <= DEDUPE_WINDOW_MS)
    if (!covered.length) return true

    // The operation row is the ONLY carrier of evidence — CampaignBidHistory has no such
    // column, so its rows are built with evidence: null. Dropping the operation row therefore
    // discarded every why-chip on the feed: 722 rows carried evidence and the endpoint
    // returned it on 0 of 500. Hand it to the field rows that replace it before letting go.
    if (op.evidence) {
      for (const f of covered) if (!f.evidence) f.evidence = op.evidence
    }
    return false
  })
}

/**
 * A change that was stopped before it was sent, or made from a file, names only its keyword, ad or ad group: the campaign it belongs to is
 * looked up, and with it its market and its money.
 */
async function giveCampaigns(items: ChangeRow[]): Promise<void> {
  const lost = items.filter((r) => !r.campaign && (r.entity.type === 'AD_TARGET' || r.entity.type === 'PRODUCT_AD' || r.entity.type === 'AD_GROUP')), ids = (type: string) => [...new Set(lost.filter((r) => r.entity.type === type).map((r) => r.entity.id))]
  if (!lost.length) return
  try {
    const [targets, ads] = await Promise.all([
      prisma.adTarget.findMany({ where: { id: { in: ids('AD_TARGET') } }, select: { id: true, adGroupId: true } }),
      prisma.adProductAd.findMany({ where: { id: { in: ids('PRODUCT_AD') } }, select: { id: true, adGroupId: true } }),
    ])
    const groupOf = new Map([...targets, ...ads].map((x) => [x.id, x.adGroupId]))
    const groups = await prisma.adGroup.findMany({ where: { id: { in: [...new Set([...ids('AD_GROUP'), ...groupOf.values()])] } }, select: { id: true, campaignId: true } })
    const campaignOf = new Map(groups.map((g) => [g.id, g.campaignId]))
    for (const r of lost) { const id = campaignOf.get(r.entity.type === 'AD_GROUP' ? r.entity.id : groupOf.get(r.entity.id) ?? ''); if (id) r.campaign = { id, name: null } }
  } catch { /* best-effort */ }
}

export interface ListChangesOpts {
  /** Scope to one rank-schedule group: resolved to its member schedules' actor strings. A group
   *  has N member AdSchedule rows and therefore N actors, which is why a single originId cannot
   *  express it. */
  groupId?: string
  from?: Date
  to?: Date
  source?: ChangeSource
  originKind?: ChangeOrigin['kind']
  originId?: string
  entityType?: string
  entityId?: string
  /**
   * KT.7 — a SET of entity ids, for a scope that is a list rather than a single row.
   *
   * One Keyword Tracker term resolves to up to 100 `AdTarget` ids, and its change log has to be
   * "every change to any of them". `entityId` cannot express that and calling this once per target
   * would be 100 queries. Purely additive: no existing caller passes it, and `entityId` still wins
   * when both are supplied, so every current behaviour is byte-identical.
   */
  entityIds?: string[]
  /**
   * Bid page (2026-10-10) — only the changes these actors wrote, filtered in both queries (as a group scope is), so one
   * writer's history is never the newest rows of every writer filtered afterwards. Absent: every actor, as before.
   */
  actors?: string[]
  campaignId?: string
  field?: string
  deliveryState?: string
  limit?: number
  /** A reader of a whole time, not of a page (the Change log): up to this many lines, instead of 500. */
  most?: number
  /** `hourly`: without what the hourly plans write every 15 minutes. Left out in both queries, so it never pushes other changes out. */
  without?: 'hourly'
}

/** The hourly plans write as these (rank-defend-<plan>, rank-plan-<family>). */
const HOURLY = 'automation:rank-'

const UNDO_WINDOW_MS = 24 * 3600 * 1000

/**
 * Action types `reverseOne` can genuinely put back. Anything absent renders as not-undoable
 * rather than as a button that fails — an undo that 409s is worse than no undo, because the
 * operator has already decided to trust it by the time they find out.
 */
const REVERSIBLE_ACTIONS = new Set([
  'update_placement_bidding',
  'AD_BUDGET_UPDATE',
  'adjust_ad_budget',
  'AD_BID_UPDATE',
])

/**
 * `payloadBefore` is NOT NULL in the schema, so "it exists" is not evidence of anything —
 * `reverseOne` restores FROM it, and `{}` produces an empty patch and a no-op undo. An object
 * with at least one key is the weakest honest test that there is a prior state to go back to.
 */
function hasRestorableBefore(before: unknown): boolean {
  return before != null && typeof before === 'object' && Object.keys(before as object).length > 0
}

/** Money and percentages, compared at the precision they are stored with. */
function sameNumber(a: unknown, b: string | null): boolean {
  if (b == null) return false
  const x = Number(a), y = Number(b)
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 0.005
}

/**
 * Ads fix 7d (review I.5) — why a change-history row cannot be undone, for the rows the pairing pass below leaves with
 * no reason. Two kinds reached the screen with none: a target bid older than its 24-hour window, and a change this feed
 * offers no undo for (an ad group's default bid, for one). Words only: `undoable` is decided elsewhere and stays as it is.
 */
export function unexplainedUndoReason(
  row: { entity: { type: string }; field: string; oldValue: string | null },
  pairedKind: boolean,
): string {
  if (row.entity.type === 'AD_TARGET' && row.field === 'bid') {
    return row.oldValue == null
      ? 'No prior value was recorded, so there is nothing to restore.'
      : `Older than the ${rollbackWindowLabel('AD_BID_UPDATE')} undo window for this kind of change.`
  }
  if (pairedKind) return 'This change could not be matched to a reversible record with certainty, so undo is not offered.'
  return 'Undo is not offered for this kind of change.'
}

/**
 * Does this operation row describe the SAME change as this field row?
 *
 * Exact agreement on the before AND after value, not proximity. Both sides must match: an op
 * that happens to share a starting value with a neighbouring change is still the wrong row to
 * undo, and on this account the same campaign's budget is rewritten repeatedly within seconds.
 */
export function opMatchesField(
  op: { payloadBefore: unknown; payloadAfter: unknown },
  row: { field: string; oldValue: string | null; newValue: string | null },
  actionType: string,
): boolean {
  const before = op.payloadBefore as Record<string, unknown> | null
  const after = op.payloadAfter as Record<string, unknown> | null
  if (!before || !after) return false

  if (actionType === 'AD_BUDGET_UPDATE') {
    return sameNumber(before.dailyBudget, row.oldValue) && sameNumber(after.dailyBudget, row.newValue)
  }

  if (actionType === 'AD_BID_UPDATE') {
    // Both sides are whole cents on this account, so no scaling — but match on BOTH ends for the
    // same reason budgets do: a target's bid is rewritten repeatedly and a shared endpoint is not
    // identity.
    return sameNumber(before.bidCents, row.oldValue) && sameNumber(after.bidCents, row.newValue)
  }

  if (actionType === 'update_placement_bidding') {
    // The field name IS the placement key ('PLACEMENT_TOP'), and the payload carries an array of
    // adjustments. A placement ABSENT from the array means 0% — the rank engine writes a partial
    // list — so a missing entry must compare as zero rather than fail to match, or a genuine
    // 45% → 0% change would never find its own record.
    const pct = (adj: unknown): number => {
      const arr = Array.isArray(adj) ? adj as Array<{ placement?: string; percentage?: number }> : []
      const hit = arr.find((a) => a?.placement === row.field)
      return Number(hit?.percentage ?? 0)
    }
    /**
     * "Absent" means 0% on BOTH sides, and it has two spellings: a placement missing from the
     * payload's adjustment array, and a null oldValue on the history row. Mapping only the
     * payload side left 96 of 200 rows — every `null → 0` placement change, which is most of
     * them — unable to match a record that described them perfectly. Same one-concept-two-
     * spellings defect this programme keeps finding; here it was mine, and it made the safety
     * check refuse work it should have allowed.
     *
     * Budgets get NO such coercion: a null budget is unknown, and unknown is not zero.
     */
    const rowPct = (v: string | null): string => (v == null ? '0' : v)
    return sameNumber(pct(before.adjustments), rowPct(row.oldValue))
      && sameNumber(pct(after.adjustments), rowPct(row.newValue))
  }

  return false
}

/**
 * `readFrom`, only for a reader of a whole time (`most`): the time from which on every line is here. Null: all of the time asked.
 * Each of the two tables gives its newest lines, so where one of them ended, the other one still goes on without it.
 * `deliveryUnread`: what became of the changes could not be read, so a line without it is not one that waits.
 */
export async function listChanges(opts: ListChangesOpts = {}): Promise<{ items: ChangeRow[]; count: number; from: Date; to: Date; members: Array<{ campaignId: string; name: string }>; readFrom?: Date | null; deliveryUnread?: true }> {
  // A group scope resolves to its members' actor strings up front, so the DB filters on
  // changedBy rather than post-filtering a wide read.
  let groupActors: string[] | null = null
  let groupMembers: Array<{ campaignId: string; name: string }> = []
  if (opts.groupId) {
    const members = await prisma.adSchedule.findMany({ where: { groupId: opts.groupId }, select: { id: true, campaignId: true } })
    groupActors = members.map((m) => `automation:rank-defend-${m.id}`)
    if (members.length) {
      const camps = await prisma.campaign.findMany({ where: { id: { in: members.map((m) => m.campaignId) } }, select: { id: true, name: true } })
      const nm = new Map(camps.map((c) => [c.id, c.name]))
      groupMembers = members.map((m) => ({ campaignId: m.campaignId, name: nm.get(m.campaignId) ?? m.campaignId }))
    }
  }

  // A group's actors, the actors asked, those of the one origin asked; more than one of them: only the actors in all.
  const askedActors = [groupActors, opts.actors?.length ? [...opts.actors] : null, actorsOfOrigin(opts.originKind, opts.originId)].filter((x) => x != null)
  const actorsIn = askedActors.length ? askedActors.reduce((a, b) => a.filter((x) => b.includes(x))) : null

  const to = opts.to ?? new Date()
  const from = opts.from ?? new Date(to.getTime() - 30 * 24 * 3600 * 1000)
  const limit = Math.max(1, Math.min(opts.most ?? 500, opts.limit ?? 100))
  // Over-fetch each source: dedupe and post-filtering both shrink the set, and a limit applied per
  // table would silently starve whichever one is busier.
  const fetchN = opts.most ? limit : Math.min(1500, limit * 5)

  const ownOps = opsOfField(opts.field)
  const [hist, logged] = await Promise.all([
    prisma.campaignBidHistory.findMany({
      where: {
        changedAt: { gte: from, lte: to },
        ...(opts.entityType ? { entityType: opts.entityType } : {}),
        ...(opts.entityId ? { entityId: opts.entityId } : opts.entityIds?.length ? { entityId: { in: opts.entityIds } } : {}),
        ...(opts.campaignId ? { campaignId: opts.campaignId } : {}),
        ...(opts.field ? { field: opts.field } : {}),
        ...(actorsIn ? { changedBy: { in: actorsIn } } : {}),
        ...(opts.without === 'hourly' ? { NOT: { changedBy: { startsWith: HOURLY } } } : {}),
      },
      orderBy: { changedAt: 'desc' },
      take: fetchN,
      select: { id: true, entityType: true, entityId: true, campaignId: true, field: true, oldValue: true, newValue: true, changedAt: true, changedBy: true, reason: true },
    }),
    prisma.advertisingActionLog.findMany({
      where: {
        createdAt: { gte: from, lte: to }, ...(ownOps ? { actionType: { in: ownOps } } : {}),
        ...(opts.entityType ? { entityType: opts.entityType } : {}),
        ...(opts.entityId ? { entityId: opts.entityId } : opts.entityIds?.length ? { entityId: { in: opts.entityIds } } : {}),
        ...(actorsIn ? { userId: { in: actorsIn } } : {}),
        ...(opts.without === 'hourly' ? { AND: [{ OR: [{ userId: null }, { NOT: { userId: { startsWith: HOURLY } } }] }] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: fetchN,
      // payloadBefore is selected for the undo test only. The column is NOT NULL in the schema,
      // so its mere presence proves nothing — `reverseOne` restores FROM it, and an empty object
      // yields an empty patch. Cheap here because this query is bounded by `take`; the same
      // column over an unbounded week cost 1.9s in the weekly digest, which is why that one
      // reads it for a single action type instead.
      select: { id: true, createdAt: true, actionType: true, entityType: true, entityId: true, userId: true, amazonResponseStatus: true, rolledBackAt: true, rollbackReason: true, payloadBefore: true, payloadAfter: true, evidence: true, outboundQueueId: true },
    }),
  ])

  // A change that was stopped before it was sent has no line in the bid history (stop-writes.ts): its log row is the line, and it
  // is never paired with the change of the same field that did happen.
  const ops = logged.filter((o) => !stoppedNote(o.evidence) && !isNormalEdit(o))
  const ownRows = logged.flatMap((o) => (stoppedNote(o.evidence) ? stoppedChange(o, opts.field) : isNormalEdit(o) ? normalChange(o, opts.field, Date.now()) : []))

  // Honest writes — why a write that did not land did not land. A queued write's op row carries no error of its own (its
  // payloadAfter is the values), so a FAILED op read "FAILED" with no reason: the reason is on its own queue row.
  const queueErrors = await unsentWriteErrors(ops)
  const opError = (o: (typeof ops)[number]): string | null =>
    ((o.payloadAfter ?? {}) as { error?: string }).error ?? (o.outboundQueueId ? queueErrors.get(o.outboundQueueId) ?? null : null)

  const now = Date.now()
  const fieldRows: ChangeRow[] = hist.map((h) => {
    const { source, origin } = parseActor(h.changedBy)
    return {
      id: `h:${h.id}`, at: h.changedAt, actor: h.changedBy, source, origin,
      entity: { type: h.entityType, id: h.entityId, name: null },
      campaign: h.campaignId ? { id: h.campaignId, name: null } : null,
      field: h.field, oldValue: h.oldValue, newValue: h.newValue, reason: h.reason,
      // CampaignBidHistory has no evidence column — these rows carry the value change,
      // and the paired AdvertisingActionLog row carries the reasoning.
      evidence: null,
      delivery: null,
      // Mirrors the rule /campaigns/:id/history already applies: only a target bid, only while the
      // prior value is known and recent. HX.7 is what will make this actionable.
      // A bid. 24h on purpose — see rollbackWindowMsFor: the rank engine supersedes these hourly.
      undoable: h.entityType === 'AD_TARGET' && h.field === 'bid' && h.oldValue != null && now - h.changedAt.getTime() < UNDO_WINDOW_MS,
      // Filled by the pairing pass below for placement and budget rows. A bid row keeps null:
      // its undo runs through the per-campaign history path, not this action-log endpoint.
      undoActionLogId: null,
    }
  })

  const opRows: ChangeRow[] = ops.map((o) => {
    const { source, origin } = parseActor(o.userId)
    const after = (o.payloadAfter ?? {}) as { note?: string; error?: string }
    return {
      id: `a:${o.id}`, at: o.createdAt, actor: o.userId, source, origin,
      entity: { type: o.entityType, id: o.entityId, name: null },
      campaign: o.entityType === 'CAMPAIGN' ? { id: o.entityId, name: null } : null,
      field: o.actionType, oldValue: null, newValue: after.note ?? null,
      reason: after.error ?? (o.rolledBackAt ? 'rolled back' : notTakenBack(o)),
      // ADX G6 — the numbers behind the prose. Null on historical rows and on any
      // writer not yet emitting it, which is most of them; absent is normal.
      evidence: (o.evidence ?? null) as Record<string, unknown> | null,
      delivery: o.amazonResponseStatus
        ? { state: opDeliveryState(o.amazonResponseStatus), attempts: 1, lastError: opError(o) }
        : null,
      /**
       * ACR.4.3 — these were hard-coded `false` while a working undo endpoint sat behind them.
       * `POST /advertising/changes/:actionLogId/undo` reverses exactly these rows — placement
       * snapshots, campaign budget/status, and bulksheet creates — so the feed was hiding a
       * capability rather than lacking one.
       *
       * The conditions mirror what `reverseOne` will actually accept, so the affordance cannot
       * promise something the server then refuses: it must have reached Amazon, it must not be
       * already undone, it must carry a before-snapshot to restore, and it must be inside the
       * window for ITS kind of change. Same rule object as the rollback service — one rule, two
       * readers, which is the only way these two stay in agreement.
       */
      undoable:
        (o.amazonResponseStatus === 'SUCCESS' || o.amazonResponseStatus === 'PENDING')
        && o.rolledBackAt == null
        && hasRestorableBefore(o.payloadBefore)
        && REVERSIBLE_ACTIONS.has(o.actionType)
        && now - o.createdAt.getTime() < rollbackWindowMsFor(o.actionType),
      undoActionLogId: o.id,
    }
  })

  /**
   * HX.3, carried over — delivery for the INLINE path.
   *
   * Placement writes push to Amazon directly rather than through the queue, so they create no
   * AdMutation row and the join below finds nothing for them. Their outcome lives on the
   * AdvertisingActionLog row instead (truthful since HX.1). Indexed here BEFORE dedupe, because
   * dedupe is about to discard exactly those op rows as duplicates of the field rows.
   * Without this every placement change reads "no delivery record" — technically true, and
   * misleading, since we do know what happened.
   */
  const PLACEMENT_FIELDS = new Set(['PLACEMENT_TOP', 'PLACEMENT_REST_OF_SEARCH', 'PLACEMENT_PRODUCT_PAGE'])
  /**
   * ACR.4.3 — the same pairing now carries the UNDO HANDLE as well as delivery.
   *
   * A field row is the readable half of an event (before → after) and the operation row is the
   * reversible half (it owns the id `POST /changes/:id/undo` takes and the snapshot `reverseOne`
   * restores from). The feed shows the readable half and dedupe discards the other, so undo was
   * unreachable for exactly the two action types that are reversible for seven days — placement
   * and budget. Measured before this change: 200 automation rows, 0 undoable, of which 172 were
   * placements and 28 were budgets, every one of them backed by a reversible operation row.
   *
   * Budget field rows are paired the same way placement rows already were. Both match on entity
   * and then NEAREST IN TIME, because an entity can be written repeatedly within one feed window
   * and the newest operation row is not necessarily the one this field row describes.
   */
  const PAIRED: Array<{ fieldMatches: (f: string) => boolean; actionType: string }> = [
    { fieldMatches: (f) => PLACEMENT_FIELDS.has(f), actionType: 'update_placement_bidding' },
    { fieldMatches: (f) => f === 'dailyBudget', actionType: 'AD_BUDGET_UPDATE' },
    // Bids too. They never appear in the automation-scoped feed today (0 of 400), but the
    // all-source feed the changelog reads carries 80 of them — every one claiming `undoable`
    // with no way to act on it. Their values pair exactly: history "26 → 20" against an op
    // carrying bidCents 26 → 20, same units, same entity id.
    { fieldMatches: (f) => f === 'bid', actionType: 'AD_BID_UPDATE' },
  ]
  const unsettled = new Map<ChangeRow, NonNullable<ChangeRow['delivery']>>()
  for (const pair of PAIRED) {
    const cand = ops.filter((o) => o.actionType === pair.actionType)
    if (!cand.length) continue
    const byEntity = new Map<string, typeof cand>()
    for (const o of cand) { const a = byEntity.get(o.entityId) ?? []; a.push(o); byEntity.set(o.entityId, a) }
    for (const r of fieldRows) {
      if (!pair.fieldMatches(r.field)) continue
      const cands = byEntity.get(r.entity.id)
      if (!cands?.length) continue
      let best = cands[0], gap = Math.abs(cands[0].createdAt.getTime() - r.at.getTime())
      for (const c of cands.slice(1)) { const g = Math.abs(c.createdAt.getTime() - r.at.getTime()); if (g < gap) { gap = g; best = c } }
      const err = opError(best)
      // Delivery keeps the looser nearest-in-time match it has always had: mis-attributing a
      // delivery chip is cosmetic, and tightening it here would regress rows that resolve today.
      // W4-12 — only a settled op says it here. A write still queued (PENDING), refused at the gate (SKIPPED) or replaced
      // before it was sent (SUPERSEDED) read APPLIED; the queued-path join below has its real state and the gate's
      // reason, and this op's own state is the fallback when that join finds nothing.
      if (best.amazonResponseStatus === 'SUCCESS' || best.amazonResponseStatus === 'FAILED') {
        r.delivery = { state: opDeliveryState(best.amazonResponseStatus), attempts: 1, lastError: err }
      } else {
        unsettled.set(r, { state: opDeliveryState(best.amazonResponseStatus), attempts: best.amazonResponseStatus === 'PENDING' ? 1 : 0, lastError: err })
      }

      /**
       * The UNDO handle is held to a much higher bar than the delivery chip, because the two
       * failure modes are not comparable: a wrong delivery chip misinforms, a wrong undo handle
       * WRITES THE WRONG VALUE TO AMAZON.
       *
       * Nearest-in-time alone is not safe enough for that. Measured on prod: every campaign with
       * budget activity has more than one budget op within six hours, the busiest has 36, and two
       * of them landed NINE SECONDS apart carrying different values (4.14 → 6.46, then
       * 6.46 → 5.17). Pairing by proximity could hand undo the wrong snapshot and restore 4.14
       * where 6.46 belonged.
       *
       * So the undo handle requires the operation row's own before/after to MATCH the field row's
       * — an exact agreement about which change this is, not an estimate. No match, no handle:
       * the row simply says it cannot be undone rather than offering a button aimed at its
       * neighbour.
       */
      /**
       * For any row this pass touches, the pairing verdict is AUTHORITATIVE — `undoable` is
       * assigned here, true or false, rather than left at whatever the row constructor guessed.
       * Bid rows made that necessary: their constructor sets `undoable` from age alone, so a bid
       * with no matching record would otherwise keep a true flag it cannot act on, which is the
       * state this whole change exists to remove.
       */
      const exact = cands.filter((c) => opMatchesField(c, r, pair.actionType))
      if (exact.length === 0) {
        r.undoable = false
        r.undoActionLogId = null
        r.undoBlockedReason = 'This change could not be matched to a reversible record with certainty, so undo is not offered.'
        continue
      }
      let chosen = exact[0], eGap = Math.abs(exact[0].createdAt.getTime() - r.at.getTime())
      for (const c of exact.slice(1)) { const g = Math.abs(c.createdAt.getTime() - r.at.getTime()); if (g < eGap) { eGap = g; chosen = c } }

      // The undo verdict is the operation row's, not the field row's — it is the thing that
      // would actually be reversed. Same predicate the op rows use, so a paired row and a bare
      // op row can never disagree about the same event.
      const landed = chosen.amazonResponseStatus === 'SUCCESS' || chosen.amazonResponseStatus === 'PENDING'
      const inWindow = now - chosen.createdAt.getTime() < rollbackWindowMsFor(chosen.actionType)
      const gaveBack = isGiveBackLog(chosen)
      if (chosen.rolledBackAt != null) r.undoBlockedReason = 'Already undone.'
      else if (gaveBack) r.undoBlockedReason = `Not undone: ${GIVE_BACK_NOT_UNDONE}`
      else if (!landed) r.undoBlockedReason = 'This change never reached Amazon, so there is nothing to reverse.'
      else if (!inWindow) r.undoBlockedReason = `Older than the ${rollbackWindowLabel(chosen.actionType)} undo window for this kind of change.`
      else if (!hasRestorableBefore(chosen.payloadBefore)) r.undoBlockedReason = 'No prior value was recorded, so there is nothing to restore.'

      const usable = landed && !gaveBack && chosen.rolledBackAt == null && inWindow && hasRestorableBefore(chosen.payloadBefore)
      const notBack = notTakenBack(chosen)
      if (notBack) r.reason = r.reason ? `${notBack} · ${r.reason}` : notBack
      r.undoable = usable
      r.undoActionLogId = usable ? chosen.id : null
    }
  }

  // What Nexus paused at the month limit goes back by its note, as long as it holds the campaign off (limit-pause.service.ts bringBack).
  const paused = fieldRows.filter((r) => r.actor === LIMIT_PAUSE_ACTOR && r.field === 'status' && r.newValue === 'PAUSED')
  if (paused.length) {
    const held = new Map((await prisma.adsLimitPause.findMany({ where: { campaignId: { in: paused.map((r) => r.entity.id) }, endedAt: null, backAt: null }, select: { campaignId: true, pausedAt: true } })).map((n) => [n.campaignId, n.pausedAt.getTime()]))
    for (const r of paused) {
      const op = ops.find((o) => o.userId === LIMIT_PAUSE_ACTOR && o.entityId === r.entity.id && (o.payloadAfter as { status?: unknown } | null)?.status === 'PAUSED' && Math.abs(o.createdAt.getTime() - r.at.getTime()) < 60_000)
      const holds = (held.get(r.entity.id) ?? Infinity) <= r.at.getTime() + 60_000
      if (op && holds && op.rolledBackAt == null && now - op.createdAt.getTime() < rollbackWindowMsFor(op.actionType)) { r.undoable = true; r.undoActionLogId = op.id }
      else r.undoBlockedReason = op?.rolledBackAt ? 'Already undone.' : holds ? 'Bring it back in the Budget Manager: it lists what Nexus paused.' : 'Nexus does not hold it off any more.'
    }
  }

  // 7d (review I.5) — a row that cannot be undone says why, as the paired rows above already do.
  for (const r of fieldRows) {
    if (!r.undoable && !r.undoBlockedReason) r.undoBlockedReason = unexplainedUndoReason(r, PAIRED.some((p) => p.fieldMatches(r.field)))
  }

  let items = [...fieldRows, ...dedupe(opRows, fieldRows), ...ownRows].sort((a, b) => b.at.getTime() - a.at.getTime())

  // Delivery for the queued path. Matched on (entityId, field, previousValue, intendedValue) and
  // then NEAREST IN TIME — taking the newest instead would stamp last night's failure onto this
  // morning's successful write of the same value.
  const fieldEntityIds = [...new Set(fieldRows.map((r) => r.entity.id))]
  let deliveryUnread = false
  if (fieldEntityIds.length) {
    try {
      const muts = await prisma.adMutation.findMany({
        where: { entityId: { in: fieldEntityIds }, createdAt: { gte: new Date(from.getTime() - 60_000) } },
        select: { entityId: true, field: true, previousValue: true, intendedValue: true, state: true, attempts: true, lastError: true, createdAt: true, outboundQueueId: true },
      })
      const key = (e: string, f: string, p: string | null, n: string | null) => `${e}|${f}|${p ?? ''}|${n ?? ''}`
      const byKey = new Map<string, typeof muts>()
      for (const m of muts) { const k = key(m.entityId, m.field, m.previousValue, m.intendedValue); const a = byKey.get(k) ?? []; a.push(m); byKey.set(k, a) }
      for (const r of items) {
        if (r.delivery || !r.id.startsWith('h:')) continue // inline delivery already resolved above
        const cands = byKey.get(key(r.entity.id, r.field, r.oldValue, r.newValue))
        if (!cands?.length) continue
        let best = cands[0], gap = Math.abs(cands[0].createdAt.getTime() - r.at.getTime())
        for (const c of cands.slice(1)) { const g = Math.abs(c.createdAt.getTime() - r.at.getTime()); if (g < gap) { gap = g; best = c } }
        r.delivery = { state: best.state, attempts: best.attempts, lastError: best.lastError }
        if (best.state === 'PENDING' && best.outboundQueueId) r.queueId = best.outboundQueueId
      }
    } catch (e) { deliveryUnread = true; logger.warn('[ads-changes] what became of the changes could not be read', { error: e instanceof Error ? e.message : String(e) }) } // it must never blank the feed
  }
  // The log row says "on its way" until somebody asks the queue: without that answer it would say it for ever.
  if (!deliveryUnread) for (const [r, delivery] of unsettled) if (!r.delivery) r.delivery = delivery
  // W4-12 — a change that never reached Amazon (refused, cancelled, replaced before it was sent, failed) offers no undo,
  // whatever its op's status says: an older op stayed PENDING when its write was refused or cancelled.
  for (const r of items) {
    if (r.undoable && r.delivery && !LANDED_OR_IN_FLIGHT.has(r.delivery.state)) {
      r.undoable = false
      r.undoActionLogId = null
      r.undoBlockedReason = 'This change never reached Amazon, so there is nothing to reverse.'
    }
  }

  // Post-filters: these read derived fields (source/origin/delivery), so they cannot be pushed
  // into the queries above.
  if (opts.source) items = items.filter((r) => r.source === opts.source)
  if (opts.originKind) items = items.filter((r) => r.origin.kind === opts.originKind)
  if (opts.originId) items = items.filter((r) => r.origin.id === opts.originId)
  if (opts.deliveryState) items = items.filter((r) => r.delivery?.state === opts.deliveryState)

  await resolveOrigins(items.slice(0, limit))
  const ends = [hist.length === fetchN ? hist.at(-1)!.changedAt : null, logged.length === fetchN ? logged.at(-1)!.createdAt : null, items.length > limit ? items[limit - 1]!.at : null].filter((d) => d !== null)
  items = items.slice(0, limit)

  await giveCampaigns(items)

  // Campaign names, so a row reads as a campaign rather than a cuid — for the entity itself and
  // for the campaign a target-level change belongs to.
  const campIds = [...new Set([
    ...items.filter((r) => r.entity.type === 'CAMPAIGN').map((r) => r.entity.id),
    ...items.map((r) => r.campaign?.id).filter(Boolean) as string[],
  ])]
  if (campIds.length) {
    try {
      const camps = await prisma.campaign.findMany({ where: { id: { in: campIds } }, select: { id: true, name: true, marketplace: true } })
      const byId = new Map(camps.map((c) => [c.id, c.name]))
      const marketById = new Map(camps.map((c) => [c.id, c.marketplace]))
      for (const r of items) {
        if (r.entity.type === 'CAMPAIGN') r.entity.name = byId.get(r.entity.id) ?? null
        if (r.campaign) r.campaign.name = byId.get(r.campaign.id) ?? null
        // CM-32 — the market of the campaign the change belongs to (its money is in that market's currency).
        r.marketplace = marketById.get(r.campaign?.id ?? (r.entity.type === 'CAMPAIGN' ? r.entity.id : '')) ?? null
      }
    } catch { /* best-effort */ }
  }

  // `members` rides along only on a group scope. A client offering a per-campaign filter needs the
  // group's FULL membership, not just the campaigns that happen to appear in this page of rows —
  // otherwise narrowing to one campaign empties the picker you would need to widen it again.
  return { items, count: items.length, from, to, members: groupMembers, ...(opts.most ? { readFrom: ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null } : {}), ...(deliveryUnread ? { deliveryUnread: true as const } : {}) }
}

/** The op states of a write that did not land: it failed, was refused or cancelled, or was replaced before it was sent. */
const UNSENT_OP_STATES: ReadonlySet<string> = new Set(['FAILED', 'SKIPPED', 'CANCELLED', 'SUPERSEDED'])

/**
 * Honest writes (2026-10-07) — the reason each write that did not land did not land, by its queue row, for the op rows
 * that carry none of their own: its typed mutation's `lastError` (what the worker settled it with: Amazon's answer,
 * the gate's reason), else the queue row's `errorMessage`. Seen live: a bid Amazon rejected (the keyword no longer
 * existed) read FAILED with no reason. Two indexed reads, only for such rows; best-effort (a failed read leaves the
 * reason empty, as before).
 */
async function unsentWriteErrors(ops: Array<{ amazonResponseStatus: string | null; outboundQueueId: string | null; payloadAfter: unknown }>): Promise<Map<string, string>> {
  const ids = [...new Set(ops.filter((o) => o.outboundQueueId && UNSENT_OP_STATES.has(o.amazonResponseStatus ?? '')
    && !((o.payloadAfter ?? {}) as { error?: string }).error).map((o) => o.outboundQueueId!))]
  const out = new Map<string, string>()
  if (!ids.length) return out
  try {
    const [muts, rows] = await Promise.all([
      prisma.adMutation.findMany({ where: { outboundQueueId: { in: ids }, lastError: { not: null } }, select: { outboundQueueId: true, lastError: true } }),
      prisma.outboundSyncQueue.findMany({ where: { id: { in: ids }, errorMessage: { not: null } }, select: { id: true, errorMessage: true } }),
    ])
    for (const r of rows) if (r.errorMessage) out.set(r.id, r.errorMessage)
    for (const m of muts) if (m.outboundQueueId && m.lastError) out.set(m.outboundQueueId, m.lastError)
  } catch { /* best-effort — a reason must never blank the feed */ }
  return out
}

/**
 * W4-12 — an action log's amazonResponseStatus as a delivery state (the AdMutation words): SUCCESS is APPLIED; a write
 * Nexus did not send (SKIPPED: the gate refused it, or no connection) reads CANCELLED, as a cancelled one; anything else
 * as it is (PENDING, FAILED, CANCELLED, SUPERSEDED). Never APPLIED unless Amazon took it.
 */
export function opDeliveryState(status: string | null): string {
  if (status === 'SUCCESS') return 'APPLIED'
  if (status === 'SKIPPED') return 'CANCELLED'
  return status ?? 'PENDING'
}

/** The delivery states of a write that reached Amazon or may still: only these can offer an undo. */
const LANDED_OR_IN_FLIGHT: ReadonlySet<string> = new Set(['APPLIED', 'PENDING', 'IN_FLIGHT'])

/** A bid Nexus shows that has not reached Amazon (bidsNotAtAmazon). */
export interface BidNotAtAmazon {
  /** The typed mutation's state: PENDING (queued, in its cancel window or waiting to retry), IN_FLIGHT (being sent), FAILED. */
  state: string
  /** The bid Amazon still has: the value the write replaced. */
  amazonBidCents: number | null
  /** When the write was queued. */
  since: Date
  /** Why it did not land, for a failed one (Amazon's answer). */
  deliveryError: string | null
}

/** How far back bidsNotAtAmazon looks: a queued write is sent within minutes, and an unsent one dead-letters after a day. */
const NOT_AT_AMAZON_WINDOW_MS = 7 * 24 * 3600 * 1000

/**
 * Honest writes (2026-10-07) — the targets whose bid in Nexus is one Amazon does not have: the newest bid write to the
 * target is still queued or being sent, or failed and left the value in Nexus (a transient failure out of retries keeps
 * it for the reconcile sweep), and Nexus still holds exactly the value that write meant to send. A write the gate
 * refused, cancelled or rejected for good put the old bid back, so it is not here; a later write Amazon took clears it.
 * For ad-targets, whose `bidCents` is Nexus's own copy. Two indexed reads per page.
 */
export async function bidsNotAtAmazon(targets: Array<{ id: string; bidCents: number }>, now: Date = new Date()): Promise<Map<string, BidNotAtAmazon>> {
  const out = new Map<string, BidNotAtAmazon>()
  if (!targets.length) return out
  const bidOf = new Map(targets.map((t) => [t.id, t.bidCents]))
  const open = await prisma.adMutation.findMany({
    where: {
      entityType: 'AD_TARGET', entityId: { in: [...bidOf.keys()] }, field: 'bid', state: { in: ['PENDING', 'IN_FLIGHT', 'FAILED'] },
      createdAt: { gte: new Date(now.getTime() - NOT_AT_AMAZON_WINDOW_MS) },
    },
    orderBy: { createdAt: 'desc' },
    select: { entityId: true, intendedValue: true, previousValue: true, state: true, lastError: true, createdAt: true },
  })
  const newest = new Map<string, (typeof open)[number]>()
  for (const m of open) if (!newest.has(m.entityId)) newest.set(m.entityId, m)
  for (const [id, m] of newest) if (m.intendedValue == null || Number(m.intendedValue) !== bidOf.get(id)) newest.delete(id)
  if (!newest.size) return out
  const landed = await prisma.adMutation.findMany({
    where: {
      entityType: 'AD_TARGET', entityId: { in: [...newest.keys()] }, field: 'bid', state: 'APPLIED',
      createdAt: { gt: new Date(Math.min(...[...newest.values()].map((m) => m.createdAt.getTime()))) },
    },
    select: { entityId: true, createdAt: true },
  })
  for (const [id, m] of newest) {
    if (landed.some((l) => l.entityId === id && l.createdAt > m.createdAt)) continue
    const before = m.previousValue == null ? NaN : Number(m.previousValue)
    out.set(id, {
      state: m.state,
      amazonBidCents: Number.isFinite(before) ? before : null,
      since: m.createdAt,
      deliveryError: m.state === 'FAILED' ? m.lastError ?? null : null,
    })
  }
  return out
}
