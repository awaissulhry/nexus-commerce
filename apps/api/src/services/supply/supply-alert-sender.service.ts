/**
 * FBA v3 FB-7 — supply (low-stock) alerts really sent: the bell, e-mail and the webhook for each supply.status_changed,
 * the 07:30 daily digest, the release of what quiet hours held, and the "Send a test" of X15.
 * Boards: design/fba-v3/X14AlertsBell (bell entries), X15AlertSettings (who hears what, Send a test, the log),
 * X16AlertDigest (digest e-mail + webhook bodies), X17AlertsDeskStates (sent / failed / bounced / quiet hours).
 * Plan: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-7. Settings, snoozes and the delivery table: FB-6
 * (supply-alert-settings.service.ts).
 *
 * ONE LEVEL CHANGE (sendSupplyAlerts, called by FB-5's durable consumer for every supply.status_changed):
 *   1. The alert level (alertLevelFor): Out, Critical, Low, Over, or Back to OK (OK after Out / Critical). Anything else
 *      (OK after Low, the same level, a first OK) says nothing.
 *   2. SILENT FIRST SEED (plan §4 "alert storm at switch-on"): while the business's settings have no `seededAt`, the
 *      first event stores `seededAt = now` (one statement, the settings row made if missing; two workers agree on the
 *      first time) and sends NOTHING. Every event whose own time (`payload.at`) is before `seededAt` sends nothing
 *      either: the backlog a new consumer group reads from the stream's start, and the levels FB-4 published before the
 *      alerts existed, never become a burst of e-mails. An event older than ALERT_MAX_AGE_MS (24 h) is a replay: nothing.
 *      FIRST SEEN: an event with `from = null` (FB-4 had never seen the SKU) sends nothing on any channel, also after
 *      the seed. One daytime movement may set `seededAt`; the nightly recompute then publishes every other at-risk SKU
 *      for the first time, and each would be an alert. The digest, the badges and the Supply desk show those SKUs; the
 *      level is stored (SupplyStatusLast), so the SKU's next real change alerts.
 *   3. Rules of the level (X15): its channels, its people (roles + team members, active in THIS business only), "where"
 *      (OWN = the own lane is at risk, AMAZON = the FBA lane, EITHER = any), the brands, "only SKUs that sold in N days"
 *      (DailySalesAggregate). The SKU is read through the business's client: a SKU of another business is not found
 *      and alerts nobody (brand wall).
 *   4. Snoozes per person (snoozeHolds): a snoozed person's in-app and e-mail rows are written SKIPPED ("snoozed").
 *   5. Quiet hours (settings.timeZone, Europe/Rome by default): in-app still arrives; e-mail and webhook are written
 *      WAITING and go at the end of quiet hours, as ONE message per recipient (releaseHeldAlerts, run by the digest
 *      cron). Out passes quiet hours on every channel while outIgnoresQuiet is on (X14: "Out always comes through").
 *   6. Dedupe: every (alert, channel, recipient) is claimed in ONE `INSERT … ON CONFLICT DO NOTHING RETURNING` on the
 *      delivery table's unique key (FB-6 deliveryDedupeKey: product + level + event). A redelivered event claims
 *      nothing and sends nothing; no unique-violation error is logged.
 *
 * CHANNELS
 *   In-app   a Notification row per person (the bell; type `supply-level`, the same shape the other alerts use), its
 *            href the page of the SKU's next step (supplyHref: Replenishment / Inbound / Stock / Outbound › FBA) as a
 *            bare path — the bell's router adds the business.
 *   E-mail   one per person through the shared transport (services/email/transport.ts sendEmail), from the business's
 *            identity (business-identity.service.ts, O3); without an identity it is FAILED with the reason, never sent
 *            as another business. With outbound e-mail off (NEXUS_ENABLE_OUTBOUND_EMAILS) the transport only logs: the
 *            row is SKIPPED with that reason, never called SENT. The row keeps the mail service's id: when that service
 *            says at Nexus's mail door that the mail bounced, the row becomes BOUNCED (settings.service markMailBounced).
 *   Webhook  the ONE webhook the settings name (Settings › Webhooks, FB-6 webhookId), signed HMAC-SHA256 through the
 *            existing path (webhook-dispatch.service.ts sendSignedWebhook: secret, signature, lib/outbound-webhook.ts
 *            rules, the subscription's lastStatus / consecutiveFails / auto-pause after 10). X16: one POST per level
 *            change (`supply.status_changed`) and one per digest (`supply.digest`), WEBHOOK_TRIES (3) tries with
 *            back-off; the row keeps attempts, the last answer's HTTP status and time; after the last try it is
 *            FAILED and the Owners hear it in the bell (X17: "Nexus tried 3 times and stopped").
 *
 * THE CRON (jobs/supply-alert-digest.job.ts, every 5 min per business through lib/cron/clustered.ts, off unless
 * NEXUS_ENABLE_SUPPLY_DIGEST_CRON=1): supplyAlertsTick → releaseHeldAlerts (WAITING rows once quiet hours are over, and
 * PENDING e-mail / webhook rows a crashed worker left for 10 min) and, once the business's local time is at or past
 * digestAt on one of its digestDays, sendSupplyDigest: one e-mail per recipient (X16: the counts, SKUs grouped by the
 * page that acts, top 3 each, links) and one `supply.digest` webhook, deduped by `digest:<dayKey>` — once per business
 * per day; a day with nothing at risk writes one SKIPPED row so the next tick does not read the whole status again.
 *
 * REPEATS (settings.repeat, born ONCE = nothing here): a SKU that stays at its level is told again, DAILY_OUT each day while it is
 * Out, WEEKLY on Mondays while it is Out, Critical or Low; at the digest's time, outside quiet hours, ONE message per person and
 * channel with all their SKUs, to the people, channels and places of each level (`sendSupplyRepeats`, deduped by `repeat:<dayKey>`).
 *
 * Kill switch: NEXUS_DISABLE_SUPPLY_STATUS=1 (FB-3) stops everything here, as does NEXUS_DISABLE_SUPPLY_ALERTS=1.
 * Never an Amazon call, a stock change, a PO or an FBA quantity.
 */
import { randomUUID } from 'node:crypto'
import type { EventEnvelope, EventPayload } from '@nexus/events'
import {
  isAtRisk, supplyHref, supplySeverity, SUPPLY_LEVEL_WORDS,
  type SupplyLevel, type SupplyPage, type SupplyStatus,
} from '@nexus/shared/supply-status'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import type { WebhookTransportOptions } from '../../lib/outbound-webhook.js'
import { logger } from '../../utils/logger.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { sendEmail as transportSendEmail } from '../email/transport.js'
import { sendSignedWebhook } from '../webhook-dispatch.service.js'
import {
  alertLevelFor, deliveryDedupeKey, readSupplyAlertSettings, snoozeHolds, SupplyAlertError,
  type AlertChannel, type AlertLevel, type AlertLevelRule, type DeliveryClaim, type SupplyAlertSettings, type SupplyAlertSettingsView,
} from './supply-alert-settings.service.js'
import { readSupplyStatuses, type SupplyStatusRead } from './supply-status.service.js'

type Payload = EventPayload<'supply.status_changed'>

export const SUPPLY_LEVEL_NOTIFICATION_TYPE = 'supply-level'
export const SUPPLY_WEBHOOK_FAILED_NOTIFICATION_TYPE = 'supply-alert-webhook-failed'
/** An event older than this is a replay (a backlog after downtime): nothing is sent for it. */
export const ALERT_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** X16: 3 tries with back-off. */
export const WEBHOOK_TRIES = 3
/** Waits between the tries (inline in the consumer, so short). */
export const WEBHOOK_BACKOFF_MS = [2_000, 6_000] as const
/** A PENDING e-mail / webhook row untouched this long was left by a worker that stopped: the cron sends it. */
export const STALE_PENDING_MS = 10 * 60 * 1000
/** The Supply desk (X16's "Open the Supply desk"). */
export const SUPPLY_DESK_PATH = '/fulfillment/replenishment/supply-desk'
export const ALERT_SETTINGS_PATH = '/settings/notifications'

const ALERT_WORDS: Record<AlertLevel, string> = { OUT: 'Out', CRITICAL: 'Critical', LOW: 'Low', BACK_TO_OK: 'Back to OK', OVER: 'Over' }
const SEVERITY_OF: Record<AlertLevel, string> = { OUT: 'danger', CRITICAL: 'danger', LOW: 'warn', BACK_TO_OK: 'success', OVER: 'info' }
const PAGE_WORDS: Record<SupplyPage, string> = { replenishment: 'Replenishment', inbound: 'Inbound', stock: 'Stock', outbound: 'Outbound › FBA' }

// ── Deps (tests replace them) ───────────────────────────────────────────────────────────────────────────────────

export interface SupplyAlertSenderDeps {
  now: () => Date
  sendEmail: typeof transportSendEmail
  /** lib/outbound-webhook.ts test seams (a local http server); production passes none. */
  webhookTransport: WebhookTransportOptions | undefined
  sleep: (ms: number) => Promise<void>
  /** The whole business's supply status (FB-3). */
  readStatuses: () => Promise<SupplyStatusRead>
}
const DEFAULT_DEPS: SupplyAlertSenderDeps = {
  now: () => new Date(),
  sendEmail: transportSendEmail,
  webhookTransport: undefined,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  readStatuses: () => readSupplyStatuses(),
}
let deps: SupplyAlertSenderDeps = DEFAULT_DEPS
/** Tests only: replace some deps (null puts the real ones back). */
export function setSupplyAlertSenderDeps(partial: Partial<SupplyAlertSenderDeps> | null): void {
  deps = partial ? { ...DEFAULT_DEPS, ...partial } : DEFAULT_DEPS
  statusCache.clear()
}

export const supplyAlertsDisabled = (): boolean =>
  process.env.NEXUS_DISABLE_SUPPLY_STATUS === '1' || process.env.NEXUS_DISABLE_SUPPLY_ALERTS === '1'

// ── Time in the business's zone (pure) ─────────────────────────────────────────────────────────────────────────

function zoned(at: Date, timeZone: string): { day: string; minutes: number; weekday: string; label: string; hhmm: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  const hour = Number(get('hour')) % 24
  const minute = Number(get('minute'))
  const label = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(at)
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: hour * 60 + minute,
    weekday: get('weekday').slice(0, 3).toUpperCase(),
    label,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  }
}
const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** The YYYY-MM-DD of an instant in the business's time zone (the dedupe day). */
export const dayKeyIn = (at: Date, timeZone: string): string => zoned(at, timeZone).day

/** Whether `at` falls in the quiet hours (From inclusive, To exclusive; the window may cross midnight). */
export function inQuietHours(at: Date, s: Pick<SupplyAlertSettings, 'quietHoursOn' | 'quietFrom' | 'quietTo' | 'timeZone'>): boolean {
  if (!s.quietHoursOn || s.quietFrom === s.quietTo) return false
  const m = zoned(at, s.timeZone).minutes
  const from = minutesOf(s.quietFrom)
  const to = minutesOf(s.quietTo)
  return from < to ? m >= from && m < to : m >= from || m < to
}

/** Whether the digest is due at `at`: on, one of its days, at or past its time (the day's dedupe key makes it once). */
export function digestDue(at: Date, s: Pick<SupplyAlertSettings, 'digestOn' | 'digestAt' | 'digestDays' | 'timeZone'>): boolean {
  if (!s.digestOn) return false
  const z = zoned(at, s.timeZone)
  return s.digestDays.includes(z.weekday) && z.minutes >= minutesOf(s.digestAt)
}

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────────────────

interface Member { userId: string; email: string; name: string; roles: string[] }

/** The business's active members, their role keys and e-mail (this business only). */
async function readMembers(): Promise<Member[]> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } },
    select: { userId: true, user: { select: { email: true, displayName: true } }, roles: { select: { role: { select: { key: true } } } } },
  })
  return rows.map((m) => ({
    userId: m.userId,
    email: (m.user.email ?? '').trim().toLowerCase(),
    name: (m.user.displayName ?? '').trim() || (m.user.email ?? '').split('@')[0] || 'A team member',
    roles: m.roles.map((r) => r.role.key),
  }))
}

/** The members a rule (roles + people) names. Pure. */
export function peopleFor(rule: Pick<AlertLevelRule, 'roles' | 'userIds'>, members: readonly Member[]): Member[] {
  return members.filter((m) => rule.userIds.includes(m.userId) || m.roles.some((r) => rule.roles.includes(r)))
}

/** The brands filter (empty = every brand; case and spaces ignored). Pure. */
export function brandPasses(brands: readonly string[], brand: string | null | undefined): boolean {
  if (brands.length === 0) return true
  const b = (brand ?? '').trim().toLowerCase()
  return !!b && brands.some((x) => x.trim().toLowerCase() === b)
}

/** "Where" (X15): OWN needs the own lane at risk, AMAZON the FBA lane; EITHER (or an unread status) passes. Pure. */
export function wherePasses(where: AlertLevelRule['where'], status: Pick<SupplyStatus, 'where' | 'level'> | null | undefined): boolean {
  if (where === 'EITHER' || !status) return true
  const which = status.where.which
  return where === 'OWN' ? which === 'OWN' || which === 'BOTH' : which === 'FBA' || which === 'BOTH'
}

const statusCache = new Map<string, { at: number; read: Promise<SupplyStatusRead> }>()
const STATUS_CACHE_MS = 60_000
/** One status read per business a minute for the level changes (a burst reads once); null when it failed. */
async function cachedStatus(productId: string): Promise<SupplyStatus | null> {
  const key = workspaceIdForQuery()
  const nowMs = Date.now()
  let hit = statusCache.get(key)
  if (!hit || nowMs - hit.at > STATUS_CACHE_MS) {
    hit = { at: nowMs, read: deps.readStatuses() }
    statusCache.set(key, hit)
  }
  try {
    return (await hit.read).statuses.find((s) => s.productId === productId) ?? null
  } catch (error) {
    statusCache.delete(key)
    logger.warn('supply alerts: status read failed; the alert goes without own / Amazon numbers', { error: String(error).slice(0, 200) })
    return null
  }
}

/** The SKUs (of `skus`) with a sale in the last `days` days. */
async function soldSkus(skus: readonly string[], days: number, now: Date): Promise<Set<string>> {
  if (skus.length === 0) return new Set()
  const since = new Date(now.getTime() - days * 86_400_000)
  since.setUTCHours(0, 0, 0, 0)
  const rows = await prisma.dailySalesAggregate.groupBy({
    by: ['sku'],
    where: { sku: { in: [...skus] }, day: { gte: since }, unitsSold: { gt: 0 } },
  })
  return new Set(rows.map((r) => r.sku))
}

async function businessName(): Promise<{ name: string; from: string | undefined; problem: string | null }> {
  const identity = await resolveBusinessIdentity()
  if (identity.ok === true) return { name: identity.identity.brandName, from: identity.identity.emailFrom, problem: null }
  // (`=== true`/`=== false`: this tsconfig is not strict, so a bare `ok` would not narrow.)
  const reason = identity.ok === false ? identity.reason : 'This business has no identity for e-mails yet.'
  const ws = await prisma.workspace.findFirst({ where: { id: workspaceIdForQuery() }, select: { name: true } }).catch(() => null)
  return { name: ws?.name ?? 'Nexus', from: undefined, problem: reason }
}

/** The webhook the settings name, or why it cannot carry supply alerts. */
async function readHook(webhookId: string | null): Promise<{ hook: Record<string, any> | null; problem: string | null }> {
  if (!webhookId) return { hook: null, problem: null }
  const hook = await prisma.notificationWebhook.findFirst({ where: { id: webhookId } })
  if (!hook) return { hook: null, problem: 'The webhook in the alert settings no longer exists in this business.' }
  if (!hook.isActive) return { hook: null, problem: 'The webhook is paused in Settings › Webhooks.' }
  if (hook.events.length > 0 && !hook.events.includes('SUPPLY_STATUS')) {
    return { hook: null, problem: 'The webhook no longer listens to Supply status (Settings › Webhooks).' }
  }
  return { hook: hook as Record<string, any>, problem: null }
}

// ── Claims (one statement, no unique-violation noise) ───────────────────────────────────────────────────────────

interface ClaimedRow { id: string; channel: AlertChannel; recipient: string; status: string }
type Claim = DeliveryClaim & { status?: 'PENDING' | 'WAITING' | 'SKIPPED' }

/**
 * Claim many deliveries at once. → the rows THIS call made (a row whose (dedupeKey, channel, recipient) was already
 * claimed is left out: the database's unique key decides, so two workers never both send).
 */
export async function claimDeliveries(claims: readonly Claim[]): Promise<ClaimedRow[]> {
  if (claims.length === 0) return []
  const at = deps.now().toISOString()
  const col = <T>(pick: (c: Claim) => T) => claims.map(pick)
  return prisma.$queryRaw<ClaimedRow[]>`
    INSERT INTO "SupplyAlertDelivery"
      ("workspaceId", id, kind, channel, recipient, "productId", sku, "fromLevel", level, "eventId", "dayKey", "dedupeKey", status, "skipReason", "createdAt", "updatedAt")
    SELECT ${workspaceIdForQuery()}, r.id, r.kind, r.channel, r.recipient, r."productId", r.sku, r."fromLevel", r.level, r."eventId",
           r."dayKey", r."dedupeKey", r.status, r."skipReason", ${at}::timestamp(3), ${at}::timestamp(3)
    FROM unnest(
      ${col(() => randomUUID())}::text[], ${col((c) => c.kind)}::text[], ${col((c) => c.channel)}::text[], ${col((c) => c.recipient ?? '')}::text[],
      ${col((c) => c.productId ?? null)}::text[], ${col((c) => c.sku ?? null)}::text[], ${col((c) => c.fromLevel ?? null)}::text[],
      ${col((c) => c.level ?? null)}::text[], ${col((c) => c.eventId ?? null)}::text[], ${col((c) => c.dayKey)}::text[],
      ${col((c) => deliveryDedupeKey(c))}::text[], ${col((c) => c.status ?? 'PENDING')}::text[], ${col((c) => c.skipReason ?? null)}::text[]
    ) AS r(id, kind, channel, recipient, "productId", sku, "fromLevel", level, "eventId", "dayKey", "dedupeKey", status, "skipReason")
    ON CONFLICT ("workspaceId", "dedupeKey", channel, recipient) DO NOTHING
    RETURNING id, channel, recipient, status`
}

interface Outcome { status: 'SENT' | 'FAILED' | 'SKIPPED'; attempts?: number; answerStatus?: number | null; answerMs?: number | null; error?: string | null; skipReason?: string | null; providerMessageId?: string | null }

async function mark(ids: readonly string[], o: Outcome, incrementBy = 1): Promise<void> {
  if (ids.length === 0) return
  await prisma.supplyAlertDelivery.updateMany({
    where: { id: { in: [...ids] } },
    data: {
      status: o.status,
      ...(o.attempts !== undefined ? { attempts: o.attempts } : { attempts: { increment: incrementBy } }),
      ...(o.answerStatus !== undefined ? { answerStatus: o.answerStatus } : {}),
      ...(o.answerMs !== undefined ? { answerMs: o.answerMs } : {}),
      error: o.error ?? null,
      skipReason: o.skipReason ?? null,
      ...(o.providerMessageId ? { providerMessageId: o.providerMessageId } : {}),
      ...(o.status === 'SENT' ? { sentAt: deps.now() } : {}),
    },
  })
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A link for an e-mail or a webhook, inside THIS business (`/w/<business>/…` with business profiles on), the way the
 * review alerts build theirs (reviews/review-alert-notify.service.ts businessWebLink). null when NEXUS_WEB_URL is unset.
 */
export function businessWebLink(path: string): string | null {
  const base = (process.env.NEXUS_WEB_URL ?? '').replace(/\/$/, '')
  if (!base) return null
  if (process.env.NEXUS_WORKSPACES_ENABLED !== '1') return `${base}${path}`
  return `${base}/w/${encodeURIComponent(workspaceIdForQuery())}${path}`
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The bell entry's title (X14): the SKU in one sentence. Pure. */
export function alertTitle(level: AlertLevel, name: string): string {
  switch (level) {
    case 'OUT': return `${name} is out`
    case 'CRITICAL': return `${name} is critical`
    case 'LOW': return `${name} is low`
    case 'BACK_TO_OK': return `${name} is back to OK`
    case 'OVER': return `${name} has more stock than it sells (Over)`
  }
}

/** "Critical → Out", or "Out" for a first level. Pure. */
export function changeWords(from: SupplyLevel | null, level: AlertLevel, to: SupplyLevel): string {
  const toWords = level === 'BACK_TO_OK' ? SUPPLY_LEVEL_WORDS[to] : ALERT_WORDS[level]
  return from ? `${SUPPLY_LEVEL_WORDS[from]} → ${toWords}` : toWords
}

/** Own and Amazon in a few words (X14 detail line): "Own 0 sellable · Amazon 4 d (Critical)". Pure. */
export function laneWords(status: Pick<SupplyStatus, 'where'> | null): string | null {
  if (!status) return null
  const own = status.where.own
  const ownWords = own.units <= 0 ? 'Own 0 sellable' : own.coverDays != null ? `Own ${Math.round(own.coverDays)} d` : `Own ${own.units}`
  const fba = status.where.fba
  if (!fba) return status.where.fbaNotRead ? `${ownWords} · Amazon not known` : ownWords
  const fbaWords = fba.units <= 0 ? 'Amazon 0' : fba.coverDays != null ? `Amazon ${Math.round(fba.coverDays)} d` : `Amazon ${fba.units}`
  return `${ownWords} · ${fbaWords} (${SUPPLY_LEVEL_WORDS[fba.level]})`
}

/** X16's webhook body for one level change. Pure. */
export function levelChangeBody(i: {
  deliveryId: string; business: string; payload: Payload; level: AlertLevel; name: string | null; status: SupplyStatus | null; url: string | null
}): Record<string, unknown> {
  const { payload: p, status: s } = i
  const pipeline: Array<Record<string, unknown>> = []
  if (s?.pipeline.po.first) pipeline.push({ kind: 'PO', ref: s.pipeline.po.first.poNumber, units: s.pipeline.po.onOrderUnits, status: s.pipeline.po.first.status })
  if (s?.pipeline.inbound.first) pipeline.push({ kind: 'INBOUND', ref: s.pipeline.inbound.first.reference, units: s.pipeline.inbound.units, eta: s.pipeline.inbound.first.eta })
  if (s && s.where.fba) pipeline.push({ kind: 'FBA_PROPOSAL', units: s.pipeline.fba.sendQty ?? 0, capReason: s.pipeline.fba.capReason })
  return {
    event: 'supply.status_changed',
    deliveryId: i.deliveryId,
    business: i.business,
    at: p.at,
    sku: p.sku,
    title: i.name ?? p.sku,
    from: p.from?.level ?? null,
    to: p.to.level,
    alert: i.level,
    where: s ? s.where.which : null,
    own: s ? { sellable: s.where.own.units, coverDays: s.where.own.coverDays } : null,
    amazon: s?.where.fba ? { units: s.where.fba.units, coverDays: s.where.fba.coverDays } : null,
    pipeline,
    next: { words: p.to.nextWords, page: p.to.nextPage ? p.to.nextPage.toUpperCase() : null, url: i.url },
  }
}

// ── Webhook with tries ──────────────────────────────────────────────────────────────────────────────────────────

interface HookResult { ok: boolean; attempts: number; answerStatus: number; answerMs: number; error: string | null }

async function postWithTries(hook: Record<string, any>, body: Record<string, unknown>, tries = WEBHOOK_TRIES): Promise<HookResult> {
  const envelope = JSON.stringify(body)
  let last: HookResult = { ok: false, attempts: 0, answerStatus: 0, answerMs: 0, error: null }
  for (let attempt = 1; attempt <= tries; attempt++) {
    const r = await sendSignedWebhook(hook, envelope, String(body.event), deps.webhookTransport)
    last = { ok: r.ok, attempts: attempt, answerStatus: r.status, answerMs: r.tookMs, error: r.ok ? null : r.error }
    if (r.ok || r.skipped) break
    if (attempt < tries) await deps.sleep(WEBHOOK_BACKOFF_MS[Math.min(attempt - 1, WEBHOOK_BACKOFF_MS.length - 1)]!)
  }
  return last
}

/** X17: a webhook that failed every try is told in the bell to the business's Owners, one unread entry per webhook. */
async function tellWebhookFailed(hook: Record<string, any>, r: HookResult, members: readonly Member[] | null): Promise<void> {
  try {
    const owners = (members ?? (await readMembers())).filter((m) => m.roles.includes('OWNER'))
    const answer = r.answerStatus ? `answered ${r.answerStatus}` : 'did not answer'
    for (const o of owners) {
      const unread = await prisma.notification.findFirst({
        where: { userId: o.userId, type: SUPPLY_WEBHOOK_FAILED_NOTIFICATION_TYPE, entityType: 'NotificationWebhook', entityId: String(hook.id), readAt: null },
        select: { id: true },
      })
      if (unread) continue
      await prisma.notification.create({
        data: {
          userId: o.userId, type: SUPPLY_WEBHOOK_FAILED_NOTIFICATION_TYPE, severity: 'danger',
          title: `The low-stock webhook ${answer}`,
          body: `Nexus tried ${r.attempts} times and stopped. In-app and e-mail still work.${r.error ? ` Last answer: ${r.error.slice(0, 200)}` : ''}`,
          entityType: 'NotificationWebhook', entityId: String(hook.id), href: ALERT_SETTINGS_PATH,
          meta: { label: hook.label ?? null, attempts: r.attempts, answerStatus: r.answerStatus } as object,
        },
      })
    }
  } catch (error) {
    logger.warn('supply alerts: could not tell the Owners about the failed webhook', { error: String(error).slice(0, 200) })
  }
}

// ── E-mail ──────────────────────────────────────────────────────────────────────────────────────────────────────

const DRY_RUN_WORDS = 'Outbound e-mail is off on this server (NEXUS_ENABLE_OUTBOUND_EMAILS): the e-mail was only logged, nothing left Nexus.'

async function sendOneEmail(to: string, msg: { from: string | undefined; subject: string; html: string; text: string; tag: string }): Promise<Outcome> {
  try {
    const r = await deps.sendEmail({ to, from: msg.from, subject: msg.subject, html: msg.html, text: msg.text, tag: msg.tag })
    if (r.dryRun) return { status: 'SKIPPED', skipReason: DRY_RUN_WORDS }
    // The mail service answers a send with an id only; a bounce arrives later and names this id (see the header).
    return r.ok ? { status: 'SENT', providerMessageId: r.messageId ?? null } : { status: 'FAILED', error: (r.error ?? 'The e-mail provider refused it.').slice(0, 500) }
  } catch (error) {
    return { status: 'FAILED', error: String(error instanceof Error ? error.message : error).slice(0, 500) }
  }
}

function mailFrame(title: string, inner: string, footer: string): string {
  // Plain HTML, no app styles (X16): readable on white in light and dark mail clients.
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5">
<div style="max-width:600px;margin:0 auto;overflow-wrap:anywhere">
<h1 style="font-size:18px;margin:0 0 12px">${esc(title)}</h1>
${inner}
<p style="margin:24px 0 0;font-size:12px;color:#475569">${esc(footer)}</p>
</div></body></html>`
}

interface ChangeLine { sku: string; name: string | null; change: string; detail: string | null; next: string; page: SupplyPage | null; link: string | null }

function changeHtml(c: ChangeLine): string {
  return `<div style="border-top:1px solid #e2e8f0;padding:10px 0">
<div><b>${esc(c.change)}</b> · ${esc(c.name ?? c.sku)} <span style="color:#475569">(${esc(c.sku)})</span></div>
${c.detail ? `<div style="color:#334155">${esc(c.detail)}</div>` : ''}
<div>Next: ${esc(c.next)}${c.link ? ` — <a href="${esc(c.link)}">Open in ${esc(c.page ? PAGE_WORDS[c.page] : 'Nexus')}</a>` : ''}</div>
</div>`
}
const changeText = (c: ChangeLine) => `${c.change} · ${c.name ?? c.sku} (${c.sku})${c.detail ? `\n${c.detail}` : ''}\nNext: ${c.next}${c.link ? `\n${c.link}` : ''}`

// ── One level change ────────────────────────────────────────────────────────────────────────────────────────────

export type SupplyAlertResult =
  | { result: 'disabled' | 'not-wanted' | 'not-an-alert' | 'seeded' | 'before-seed' | 'too-old' | 'first-seen' | 'level-off' | 'not-found' | 'brand' | 'not-sold' | 'where' }
  | { result: 'sent'; claimed: number; inApp: number; emails: number; webhooks: number; waiting: number; skipped: number; failed: number }

/** Store the first-seed time (once per business; two workers agree on the first). → the stored time. */
async function ensureSeeded(now: Date): Promise<Date> {
  const at = now.toISOString()
  const rows = await prisma.$queryRaw<Array<{ seededAt: Date }>>`
    INSERT INTO "SupplyAlertSetting" ("workspaceId", id, "seededAt", "createdAt", "updatedAt")
    VALUES (${workspaceIdForQuery()}, ${randomUUID()}, ${at}::timestamp(3), ${at}::timestamp(3), ${at}::timestamp(3))
    ON CONFLICT ("workspaceId") DO UPDATE SET "seededAt" = COALESCE("SupplyAlertSetting"."seededAt", EXCLUDED."seededAt")
    RETURNING "seededAt"`
  return new Date(rows[0]!.seededAt)
}

/**
 * Send the alerts of one supply.status_changed (FB-5's consumer calls it for every delivery). Idempotent: a
 * redelivery claims nothing and sends nothing. Throws only when the database fails (the broker then redelivers).
 */
export async function sendSupplyAlerts(envelope: Pick<EventEnvelope, 'id' | 'type' | 'payload'>): Promise<SupplyAlertResult> {
  if (supplyAlertsDisabled()) return { result: 'disabled' }
  if (envelope.type !== 'supply.status_changed') return { result: 'not-wanted' }
  const p = envelope.payload as Payload
  const level = alertLevelFor(p.from?.level ?? null, p.to.level)
  if (!level) return { result: 'not-an-alert' }
  const now = deps.now()
  const eventAt = new Date(p.at)

  const view = await readSupplyAlertSettings()
  if (!view.seededAt) {
    await ensureSeeded(now)
    logger.info('supply alerts: first seed — this business\'s levels are stored, nothing is sent for them', { productId: p.productId })
    return { result: 'seeded' }
  }
  if (Number.isNaN(eventAt.getTime()) || eventAt.getTime() < new Date(view.seededAt).getTime()) return { result: 'before-seed' }
  if (now.getTime() - eventAt.getTime() > ALERT_MAX_AGE_MS) return { result: 'too-old' }
  // Never seen before: no change to tell (after the seed check, so such an event can still set the seed time).
  if (!p.from) return { result: 'first-seen' }

  const settings = view.settings
  const rule = settings.levels[level]
  if (!rule.inApp && !rule.email && !rule.webhook) return { result: 'level-off' }

  // The SKU through the business's own client: another business's SKU is not found (brand wall).
  const product = await prisma.product.findFirst({ where: { id: p.productId }, select: { id: true, sku: true, name: true, brand: true } })
  if (!product) return { result: 'not-found' }
  if (!brandPasses(settings.brands, product.brand)) return { result: 'brand' }
  if (!(await soldSkus([product.sku], settings.soldWithinDays, now)).has(product.sku)) return { result: 'not-sold' }

  const needStatus = rule.where !== 'EITHER' || rule.webhook || rule.email
  const status = needStatus ? await cachedStatus(product.id) : null
  if (level !== 'BACK_TO_OK' && !wherePasses(rule.where, status)) return { result: 'where' }

  const members = rule.inApp || rule.email ? await readMembers() : []
  const people = peopleFor(rule, members)
  const snoozes = people.length
    ? await prisma.supplyAlertSnooze.findMany({ where: { productId: product.id, userId: { in: people.map((m) => m.userId) } } })
    : []
  const snoozed = new Set(snoozes.filter((s) => snoozeHolds(s, p.to.level, now)).map((s) => s.userId))

  const dayKey = dayKeyIn(eventAt, settings.timeZone)
  const quiet = inQuietHours(now, settings) && !(level === 'OUT' && settings.outIgnoresQuiet)
  const base = { kind: 'LEVEL_CHANGE' as const, productId: product.id, sku: product.sku, fromLevel: p.from?.level ?? null, level, eventId: envelope.id ?? null, dayKey }
  const claims: Claim[] = []
  if (rule.inApp) {
    for (const m of people) claims.push({ ...base, channel: 'IN_APP', recipient: m.userId, ...(snoozed.has(m.userId) ? { status: 'SKIPPED', skipReason: 'snoozed' } : {}) })
  }
  if (rule.email) {
    const seen = new Set<string>()
    for (const m of people) {
      if (!m.email || seen.has(m.email)) continue
      seen.add(m.email)
      claims.push({ ...base, channel: 'EMAIL', recipient: m.email,
        ...(snoozed.has(m.userId) ? { status: 'SKIPPED', skipReason: 'snoozed' } : quiet ? { status: 'WAITING', skipReason: 'quiet hours' } : {}) })
    }
  }
  let hook: Record<string, any> | null = null
  if (rule.webhook && settings.webhookId) {
    const read = await readHook(settings.webhookId)
    hook = read.hook
    claims.push({ ...base, channel: 'WEBHOOK', recipient: settings.webhookId,
      ...(read.problem ? { status: 'SKIPPED', skipReason: read.problem } : quiet ? { status: 'WAITING', skipReason: 'quiet hours' } : {}) })
  }

  const won = await claimDeliveries(claims)
  const out = { result: 'sent' as const, claimed: won.length, inApp: 0, emails: 0, webhooks: 0, waiting: 0, skipped: 0, failed: 0 }
  for (const r of won) {
    if (r.status === 'WAITING') out.waiting++
    if (r.status === 'SKIPPED') out.skipped++
  }
  const pending = won.filter((r) => r.status === 'PENDING')
  if (pending.length === 0) return out

  const name = product.name?.trim() || product.sku
  const href = supplyHref(p.to.nextPage ?? 'stock', { productId: product.id, sku: product.sku })
  const detail = laneWords(status)
  const change = changeWords(p.from?.level ?? null, level, p.to.level)

  // In-app: the bell.
  const inApp = pending.filter((r) => r.channel === 'IN_APP')
  if (inApp.length) {
    await prisma.notification.createMany({
      data: inApp.map((r) => ({
        userId: r.recipient, type: SUPPLY_LEVEL_NOTIFICATION_TYPE, severity: SEVERITY_OF[level],
        title: alertTitle(level, name), body: detail ? `${detail}. Next: ${p.to.nextWords}` : `Next: ${p.to.nextWords}`,
        entityType: 'Product', entityId: product.id, href,
        meta: { deliveryId: r.id, sku: product.sku, productId: product.id, from: p.from?.level ?? null, to: p.to.level, level,
          change, nextPage: p.to.nextPage, nextWords: p.to.nextWords, eventId: envelope.id ?? null, at: p.at } as object,
      })),
    })
    await mark(inApp.map((r) => r.id), { status: 'SENT' })
    out.inApp = inApp.length
  }

  const emails = pending.filter((r) => r.channel === 'EMAIL')
  const hooks = pending.filter((r) => r.channel === 'WEBHOOK')
  const biz = emails.length || hooks.length ? await businessName() : null

  for (const r of emails) {
    if (biz!.problem) {
      await mark([r.id], { status: 'FAILED', error: biz!.problem })
      out.failed++
      continue
    }
    const link = businessWebLink(href)
    const line: ChangeLine = { sku: product.sku, name, change, detail, next: p.to.nextWords, page: p.to.nextPage, link }
    const footer = `You get this because you hear about ${ALERT_WORDS[level]} SKUs in ${biz!.name}. Change it in Nexus › Settings › Notifications (${biz!.name}).`
    const o = await sendOneEmail(r.recipient, {
      from: biz!.from, subject: `${biz!.name} · ${product.sku} ${change}`, tag: `supply-alert-${level.toLowerCase()}`,
      html: mailFrame(alertTitle(level, name), changeHtml(line), footer), text: `${alertTitle(level, name)}\n\n${changeText(line)}\n\n${footer}`,
    })
    await mark([r.id], o)
    if (o.status === 'SENT') out.emails++
    else if (o.status === 'FAILED') out.failed++
    else out.skipped++
  }

  for (const r of hooks) {
    if (!hook) continue
    const body = levelChangeBody({ deliveryId: r.id, business: biz!.name, payload: p, level, name, status, url: businessWebLink(href) })
    const h = await postWithTries(hook, body)
    await mark([r.id], { status: h.ok ? 'SENT' : 'FAILED', attempts: h.attempts, answerStatus: h.answerStatus, answerMs: h.answerMs, error: h.error })
    if (h.ok) out.webhooks++
    else {
      out.failed++
      await tellWebhookFailed(hook, h, members.length ? members : null)
    }
  }
  return out
}

// ── Release what quiet hours held (and what a stopped worker left) ──────────────────────────────────────────────

interface HeldRow { id: string; channel: string; recipient: string; productId: string | null; sku: string | null; fromLevel: string | null; level: string | null; eventId: string | null; createdAt: Date }

/**
 * Send the e-mails and webhook POSTs quiet hours held, as ONE message per recipient (X15), once quiet hours are over;
 * also the PENDING ones a worker left STALE_PENDING_MS ago. An older change of a SKU that changed again is SKIPPED
 * ("a newer change replaced it"). Each row is taken in one UPDATE … RETURNING, so two ticks never send it twice.
 */
export async function releaseHeldAlerts(settings?: SupplyAlertSettings): Promise<{ released: number; sent: number; failed: number; skipped: number }> {
  const done = { released: 0, sent: 0, failed: 0, skipped: 0 }
  if (supplyAlertsDisabled()) return done
  const now = deps.now()
  const s = settings ?? (await readSupplyAlertSettings()).settings
  if (inQuietHours(now, s)) return done
  const staleBefore = new Date(now.getTime() - STALE_PENDING_MS).toISOString()
  const at = now.toISOString()
  const taken = await prisma.$queryRaw<HeldRow[]>`
    UPDATE "SupplyAlertDelivery" SET status = 'PENDING', "skipReason" = NULL, "updatedAt" = ${at}::timestamp(3)
    WHERE id IN (
      SELECT id FROM "SupplyAlertDelivery"
      WHERE "workspaceId" = ${workspaceIdForQuery()} AND kind = 'LEVEL_CHANGE' AND channel IN ('EMAIL', 'WEBHOOK')
        AND (status = 'WAITING' OR (status = 'PENDING' AND "updatedAt" < ${staleBefore}::timestamp(3)))
      ORDER BY "createdAt" ASC LIMIT 500
      FOR UPDATE SKIP LOCKED)
    RETURNING id, channel, recipient, "productId", sku, "fromLevel", level, "eventId", "createdAt"`
  if (taken.length === 0) return done
  done.released = taken.length

  // What each change said: its outbox event (the next step); the row alone when the event was pruned.
  const eventIds = [...new Set(taken.map((r) => r.eventId).filter((x): x is string => !!x))]
  const events = eventIds.length
    ? await prisma.$queryRaw<Array<{ eventId: string; payload: Payload }>>`
        SELECT "eventId", payload FROM "EventOutbox" WHERE "workspaceId" = ${workspaceIdForQuery()} AND "eventId" = ANY(${eventIds}::text[])`
    : []
  const payloadOf = new Map(events.map((e) => [e.eventId, e.payload]))
  const productIds = [...new Set(taken.map((r) => r.productId).filter((x): x is string => !!x))]
  const names = new Map((await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true } })).map((x) => [x.id, x.name]))

  // A change sent since (Out comes through quiet hours) makes an older held one of the same SKU and recipient stale.
  const takenIds = new Set(taken.map((r) => r.id))
  const later = await prisma.supplyAlertDelivery.findMany({
    where: { kind: 'LEVEL_CHANGE', productId: { in: productIds }, channel: { in: ['EMAIL', 'WEBHOOK'] }, id: { notIn: [...takenIds] } },
    select: { productId: true, channel: true, recipient: true, createdAt: true },
  })
  const newestOther = new Map<string, number>()
  for (const l of later) {
    const key = `${l.channel}\u0000${l.recipient}\u0000${l.productId}`
    newestOther.set(key, Math.max(newestOther.get(key) ?? 0, l.createdAt.getTime()))
  }

  const groups = new Map<string, HeldRow[]>()
  for (const r of taken) {
    const key = `${r.channel}\u0000${r.recipient}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const biz = await businessName()
  for (const rows of groups.values()) {
    // The newest change per SKU goes; an older one of the same SKU is replaced.
    const newest = new Map<string, HeldRow>()
    for (const r of [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())) if (!newest.has(r.productId ?? r.id)) newest.set(r.productId ?? r.id, r)
    const isStale = (r: HeldRow) => (newestOther.get(`${r.channel}\u0000${r.recipient}\u0000${r.productId}`) ?? 0) > r.createdAt.getTime()
    const keep = [...newest.values()].filter((r) => !isStale(r))
    const stale = [...newest.values()].filter(isStale).map((r) => r.id)
    const replaced = rows.filter((r) => !newest.has(r.productId ?? r.id) || newest.get(r.productId ?? r.id) !== r).map((r) => r.id)
    await mark(replaced, { status: 'SKIPPED', skipReason: 'A newer change of this SKU replaced it.' }, 0)
    await mark(stale, { status: 'SKIPPED', skipReason: 'A later alert of this SKU was already sent.' }, 0)
    done.skipped += replaced.length + stale.length

    const lines = keep.map((r): ChangeLine & { row: HeldRow; payload: Payload | null } => {
      const payload = (r.eventId && payloadOf.get(r.eventId)) || null
      const level = (r.level ?? 'LOW') as AlertLevel
      const page = payload?.to.nextPage ?? null
      return {
        row: r, payload, sku: r.sku ?? '', name: (r.productId && names.get(r.productId)) || null,
        change: changeWords((r.fromLevel as SupplyLevel | null) ?? null, level, payload?.to.level ?? (level === 'BACK_TO_OK' ? 'OK' : (level as SupplyLevel))),
        detail: null, next: payload?.to.nextWords ?? 'Open the Supply desk', page,
        link: businessWebLink(r.productId ? supplyHref(page ?? 'stock', { productId: r.productId, sku: r.sku ?? '' }) : SUPPLY_DESK_PATH),
      }
    })
    const ids = keep.map((r) => r.id)
    if (ids.length === 0) continue
    const channel = rows[0]!.channel
    const recipient = rows[0]!.recipient
    if (channel === 'EMAIL') {
      if (biz.problem) {
        await mark(ids, { status: 'FAILED', error: biz.problem })
        done.failed += ids.length
        continue
      }
      const title = `${lines.length} SKU${lines.length === 1 ? '' : 's'} changed level during quiet hours`
      const footer = `Held during quiet hours (${s.quietFrom}–${s.quietTo}, ${s.timeZone}) and sent as one message. Change it in Nexus › Settings › Notifications (${biz.name}).`
      const o = await sendOneEmail(recipient, {
        from: biz.from, subject: `${biz.name} · ${title}`, tag: 'supply-alert-quiet-release',
        html: mailFrame(title, lines.map(changeHtml).join('\n'), footer), text: `${title}\n\n${lines.map(changeText).join('\n\n')}\n\n${footer}`,
      })
      await mark(ids, o)
      if (o.status === 'SENT') done.sent += ids.length
      else if (o.status === 'FAILED') done.failed += ids.length
      else done.skipped += ids.length
    } else {
      const { hook, problem } = await readHook(recipient)
      if (!hook) {
        await mark(ids, { status: 'SKIPPED', skipReason: problem ?? 'No webhook.' }, 0)
        done.skipped += ids.length
        continue
      }
      const body = {
        event: 'supply.status_changed', deliveryId: ids[0], business: biz.name, heldBy: 'quiet hours',
        changes: lines.map((l) => ({
          sku: l.sku, title: l.name ?? l.sku, from: l.row.fromLevel, to: l.payload?.to.level ?? null, alert: l.row.level, at: l.payload?.at ?? null,
          next: { words: l.next, page: l.page ? l.page.toUpperCase() : null, url: l.link },
        })),
      }
      const h = await postWithTries(hook, body)
      await mark(ids, { status: h.ok ? 'SENT' : 'FAILED', attempts: h.attempts, answerStatus: h.answerStatus, answerMs: h.answerMs, error: h.error })
      if (h.ok) done.sent += ids.length
      else {
        done.failed += ids.length
        await tellWebhookFailed(hook, h, null)
      }
    }
  }
  return done
}

// ── The daily digest (X16) ──────────────────────────────────────────────────────────────────────────────────────

const DIGEST_GROUPS: Array<{ page: SupplyPage; words: (n: number) => string; key: string }> = [
  { page: 'replenishment', key: 'REPLENISHMENT', words: (n) => `Replenishment · ${n} to order` },
  { page: 'inbound', key: 'INBOUND', words: (n) => `Inbound · ${n} on the way` },
  { page: 'outbound', key: 'OUTBOUND_FBA', words: (n) => `Outbound › FBA · ${n} ${n === 1 ? 'send' : 'sends'}` },
  { page: 'stock', key: 'STOCK', words: (n) => `Stock · ${n} ${n === 1 ? 'move' : 'moves'}` },
]
const DIGEST_TOP = 3

export interface DigestContent {
  subject: string
  html: string
  text: string
  counts: { OUT: number; CRITICAL: number; LOW: number; BACK_TO_OK: number }
  byPage: Record<string, number>
  total: number
}

/** X16's e-mail and counts from the at-risk statuses (already filtered). Pure. */
export function renderDigest(i: {
  business: string; atRisk: readonly SupplyStatus[]; backToOk: number; at: Date; timeZone: string; digestAt: string; link: (path: string) => string | null
}): DigestContent {
  const rows = [...i.atRisk].sort((a, b) => supplySeverity(a.level) - supplySeverity(b.level)
    || (a.coverDays.own ?? a.coverDays.fba ?? 0) - (b.coverDays.own ?? b.coverDays.fba ?? 0) || a.sku.localeCompare(b.sku))
  const counts = {
    OUT: rows.filter((r) => r.level === 'OUT').length,
    CRITICAL: rows.filter((r) => r.level === 'CRITICAL').length,
    LOW: rows.filter((r) => r.level === 'LOW').length,
    BACK_TO_OK: i.backToOk,
  }
  const z = zoned(i.at, i.timeZone)
  const subject = `${i.business} · ${counts.OUT} out, ${counts.CRITICAL} critical, ${counts.LOW} low — ${z.label}`
  const byPage: Record<string, number> = {}
  const htmlParts: string[] = []
  const textParts: string[] = []
  const tile = (n: number, words: string) => `<td style="padding:8px 12px;border:1px solid #e2e8f0;overflow-wrap:normal"><div style="font-size:20px;font-weight:700">${n}</div><div style="color:#475569">${esc(words)}</div></td>`
  htmlParts.push(`<p style="margin:0 0 12px">Good morning. ${rows.length} SKU${rows.length === 1 ? ' needs' : 's need'} a step today.</p>`)
  htmlParts.push(`<table style="border-collapse:collapse;margin:0 0 16px"><tr>${tile(counts.OUT, 'Out')}${tile(counts.CRITICAL, 'Critical')}${tile(counts.LOW, 'Low')}${tile(counts.BACK_TO_OK, 'Back to OK since yesterday')}</tr></table>`)
  textParts.push(`Good morning. ${rows.length} SKU${rows.length === 1 ? ' needs' : 's need'} a step today.`, `${counts.OUT} Out · ${counts.CRITICAL} Critical · ${counts.LOW} Low · ${counts.BACK_TO_OK} Back to OK since yesterday`)
  for (const g of DIGEST_GROUPS) {
    const inGroup = rows.filter((r) => r.next.page === g.page)
    byPage[g.key] = inGroup.length
    if (inGroup.length === 0) continue
    htmlParts.push(`<h2 style="font-size:15px;margin:16px 0 4px">${esc(g.words(inGroup.length))}</h2>`)
    textParts.push('', g.words(inGroup.length))
    for (const r of inGroup.slice(0, DIGEST_TOP)) {
      const link = i.link(r.next.href ?? supplyHref(g.page, { productId: r.productId, sku: r.sku }))
      const line: ChangeLine = { sku: r.sku, name: r.name, change: SUPPLY_LEVEL_WORDS[r.level], detail: laneWords(r), next: r.next.words, page: g.page, link }
      htmlParts.push(changeHtml(line))
      textParts.push(changeText(line))
    }
  }
  const desk = i.link(SUPPLY_DESK_PATH)
  htmlParts.push(`<p style="margin:16px 0 0">+ the rest — all ${rows.length} in the Supply desk${desk ? `: <a href="${esc(desk)}">Open the Supply desk</a>` : ''}</p>`)
  textParts.push('', `+ the rest — all ${rows.length} in the Supply desk${desk ? `: ${desk}` : ''}`)
  const footer = `Sent at ${i.digestAt} because ${rows.length} SKU${rows.length === 1 ? ' is' : 's are'} at risk. Change who gets this in Nexus › Settings › Notifications (${i.business}). Numbers as of ${z.hhmm}.`
  return {
    subject,
    html: mailFrame(`${i.business} · low-stock digest`, htmlParts.join('\n'), footer),
    text: `${textParts.join('\n')}\n\n${footer}`,
    counts, byPage, total: rows.length,
  }
}

export type DigestResult =
  | { result: 'disabled' | 'not-due' | 'already-sent' | 'nothing-at-risk' | 'no-recipients' }
  | { result: 'sent'; dayKey: string; total: number; emails: number; failed: number; skipped: number; webhook: 'SENT' | 'FAILED' | 'SKIPPED' | null }

/** The digest for today, when due (`force` skips the time check, for a test or a manual run). Once per business per day. */
export async function sendSupplyDigest(opts: { settings?: SupplyAlertSettings; force?: boolean } = {}): Promise<DigestResult> {
  if (supplyAlertsDisabled()) return { result: 'disabled' }
  const now = deps.now()
  const s = opts.settings ?? (await readSupplyAlertSettings()).settings
  if (!opts.force && !digestDue(now, s)) return { result: 'not-due' }
  const dayKey = dayKeyIn(now, s.timeZone)
  const dedupeKey = deliveryDedupeKey({ kind: 'DIGEST', dayKey })
  // Once per day: any digest row of today (sent, failed or "nothing at risk") ends it before the status read.
  if (await prisma.supplyAlertDelivery.findFirst({ where: { kind: 'DIGEST', dedupeKey }, select: { id: true } })) return { result: 'already-sent' }

  const members = await readMembers()
  const to = new Set<string>()
  for (const m of peopleFor({ roles: s.digestRoles, userIds: s.digestUserIds }, members)) if (m.email) to.add(m.email)
  for (const e of s.digestEmails) to.add(e.toLowerCase())
  if (to.size === 0 && !s.webhookId) {
    await claimDeliveries([{ kind: 'DIGEST', channel: 'EMAIL', recipient: '', dayKey, status: 'SKIPPED', skipReason: 'Nobody gets the digest: no member holds its roles and no address is set.' }])
    return { result: 'no-recipients' }
  }

  const read = await deps.readStatuses()
  let atRisk = read.statuses.filter((r) => isAtRisk(r.level))
  if (atRisk.length && s.brands.length) {
    const brands = new Map((await prisma.product.findMany({ where: { id: { in: atRisk.map((r) => r.productId) } }, select: { id: true, brand: true } })).map((x) => [x.id, x.brand]))
    atRisk = atRisk.filter((r) => brandPasses(s.brands, brands.get(r.productId)))
  }
  if (atRisk.length) {
    const sold = await soldSkus(atRisk.map((r) => r.sku), s.soldWithinDays, now)
    atRisk = atRisk.filter((r) => sold.has(r.sku))
  }
  if (atRisk.length === 0) {
    // "Sent only when something is at risk" (X15); the row ends today's checks.
    await claimDeliveries([{ kind: 'DIGEST', channel: 'EMAIL', recipient: '', dayKey, status: 'SKIPPED', skipReason: 'Nothing at risk today.' }])
    return { result: 'nothing-at-risk' }
  }

  const { hook, problem: hookProblem } = await readHook(s.webhookId)

  const since = new Date(now.getTime() - 86_400_000).toISOString()
  const back = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(DISTINCT subject)::int AS n FROM "EventOutbox"
    WHERE "workspaceId" = ${workspaceIdForQuery()} AND type = 'supply.status_changed' AND "occurredAt" >= ${since}::timestamp(3)
      AND payload->'to'->>'level' = 'OK' AND payload->'from'->>'level' IN ('OUT', 'CRITICAL')`
  const biz = await businessName()
  const content = renderDigest({ business: biz.name, atRisk, backToOk: back[0]?.n ?? 0, at: now, timeZone: s.timeZone, digestAt: s.digestAt, link: (path) => businessWebLink(path) })

  const claims: Claim[] = [...to].map((email) => ({ kind: 'DIGEST', channel: 'EMAIL', recipient: email, dayKey }))
  if (s.webhookId) claims.push({ kind: 'DIGEST', channel: 'WEBHOOK', recipient: s.webhookId, dayKey, ...(hookProblem ? { status: 'SKIPPED', skipReason: hookProblem } : {}) })
  const won = await claimDeliveries(claims)
  const result = { result: 'sent' as const, dayKey, total: content.total, emails: 0, failed: 0, skipped: 0, webhook: null as 'SENT' | 'FAILED' | 'SKIPPED' | null }
  for (const r of won) {
    if (r.status === 'SKIPPED') {
      if (r.channel === 'WEBHOOK') result.webhook = 'SKIPPED'
      continue
    }
    if (r.channel === 'EMAIL') {
      const o: Outcome = biz.problem ? { status: 'FAILED', error: biz.problem }
        : await sendOneEmail(r.recipient, { from: biz.from, subject: content.subject, html: content.html, text: content.text, tag: 'supply-digest' })
      await mark([r.id], o)
      if (o.status === 'SENT') result.emails++
      else if (o.status === 'FAILED') result.failed++
      else result.skipped++
    } else if (hook) {
      const body = { event: 'supply.digest', deliveryId: r.id, business: biz.name, day: dayKey, counts: content.counts, byPage: content.byPage, total: content.total, url: businessWebLink(SUPPLY_DESK_PATH) }
      const h = await postWithTries(hook, body)
      await mark([r.id], { status: h.ok ? 'SENT' : 'FAILED', attempts: h.attempts, answerStatus: h.answerStatus, answerMs: h.answerMs, error: h.error })
      result.webhook = h.ok ? 'SENT' : 'FAILED'
      if (!h.ok) await tellWebhookFailed(hook, h, members)
    }
  }
  return result
}

// ── Told again: a SKU that stays at its level (settings.repeat) ─────────────────────────────────────────────────

/** Whether a repeat is due: chosen, at or past the digest's time, outside quiet hours; the weekly one on Mondays. Pure. */
export function repeatDue(at: Date, s: Pick<SupplyAlertSettings, 'repeat' | 'digestAt' | 'quietHoursOn' | 'quietFrom' | 'quietTo' | 'timeZone'>): boolean {
  if (s.repeat === 'ONCE') return false
  const z = zoned(at, s.timeZone)
  return z.minutes >= minutesOf(s.digestAt) && !inQuietHours(at, s) && (s.repeat === 'DAILY_OUT' || z.weekday === 'MON')
}
/** The levels a repeat tells of. */
export const repeatLevels = (r: SupplyAlertSettings['repeat']): AlertLevel[] => (r === 'DAILY_OUT' ? ['OUT'] : r === 'WEEKLY' ? ['OUT', 'CRITICAL', 'LOW'] : [])
/** A repeat brings no news: every snooze that still runs silences it, for Out too (a level CHANGE to Out breaks a snooze). Pure. */
export const repeatSnoozed = (s: { mode: string; until: Date | null; levelAtSnooze: string | null }, level: SupplyLevel, now: Date): boolean =>
  s.mode === 'MUTE' || (s.mode === 'UNTIL' ? !!s.until && s.until.getTime() > now.getTime() : s.mode === 'LEVEL_CHANGE' && s.levelAtSnooze === level)

/** "3 SKUs are still Out" / "5 SKUs are still Out, Critical or Low". Pure. */
export function stillWords(rows: ReadonlyArray<{ level: SupplyLevel }>): string {
  const levels = (['OUT', 'CRITICAL', 'LOW'] as const).filter((l) => rows.some((r) => r.level === l)).map((l) => ALERT_WORDS[l])
  const list = levels.length > 1 ? `${levels.slice(0, -1).join(', ')} or ${levels[levels.length - 1]}` : levels[0] ?? ''
  return `${rows.length} ${rows.length === 1 ? 'SKU is' : 'SKUs are'} still ${list}`
}

const REPEAT_LINES = 25
export type RepeatResult =
  | { result: 'disabled' | 'not-due' | 'not-seeded' | 'already-sent' | 'nothing' }
  | { result: 'sent'; skus: number; inApp: number; emails: number; webhook: 'SENT' | 'FAILED' | 'SKIPPED' | null; failed: number }

/** Tell again of the SKUs that stay at their level, when a repeat is chosen and due. Once per business per day. */
export async function sendSupplyRepeats(view: SupplyAlertSettingsView): Promise<RepeatResult> {
  if (supplyAlertsDisabled()) return { result: 'disabled' }
  const s = view.settings
  const now = deps.now()
  if (!repeatDue(now, s)) return { result: 'not-due' }
  // The silent first seed holds here too: levels that stood before the alerts existed are no news of a stopped shelf.
  if (!view.seededAt) return { result: 'not-seeded' }
  const dayKey = dayKeyIn(now, s.timeZone)
  const dedupeKey = deliveryDedupeKey({ kind: 'DIGEST', repeat: true, dayKey })
  if (await prisma.supplyAlertDelivery.findFirst({ where: { kind: 'DIGEST', dedupeKey }, select: { id: true } })) return { result: 'already-sent' }
  const nothing = async (why: string): Promise<RepeatResult> => {
    await claimDeliveries([{ kind: 'DIGEST', repeat: true, channel: 'EMAIL', recipient: '', dayKey, level: 'OUT', status: 'SKIPPED', skipReason: why }])
    return { result: 'nothing' }
  }

  const levels = repeatLevels(s.repeat).filter((l) => s.levels[l].inApp || s.levels[l].email || s.levels[l].webhook)
  let rows = levels.length ? (await deps.readStatuses()).statuses.filter((r) => (levels as readonly string[]).includes(r.level)) : []
  if (rows.length && s.brands.length) {
    const brands = new Map((await prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, brand: true } })).map((x) => [x.id, x.brand]))
    rows = rows.filter((r) => brandPasses(s.brands, brands.get(r.productId)))
  }
  if (rows.length) {
    const sold = await soldSkus(rows.map((r) => r.sku), s.soldWithinDays, now)
    // A SKU whose change was told today already is no repeat today.
    const today = new Set((await prisma.supplyAlertDelivery.findMany({ where: { kind: 'LEVEL_CHANGE', dayKey, productId: { in: rows.map((r) => r.productId) } }, select: { productId: true } })).map((r) => r.productId))
    rows = rows.filter((r) => sold.has(r.sku) && !today.has(r.productId) && wherePasses(s.levels[r.level as AlertLevel].where, r))
  }
  if (rows.length === 0) return nothing('No SKU stayed at its level.')
  rows = [...rows].sort((a, b) => supplySeverity(a.level) - supplySeverity(b.level) || a.sku.localeCompare(b.sku))

  const members = await readMembers()
  const snoozes = await prisma.supplyAlertSnooze.findMany({ where: { productId: { in: rows.map((r) => r.productId) } } })
  const quietFor = new Map(snoozes.map((x) => [`${x.userId}\u0000${x.productId}`, x]))
  const listFor = (m: Member, way: 'inApp' | 'email') => rows.filter((r) => {
    const rule = s.levels[r.level as AlertLevel]
    const snooze = quietFor.get(`${m.userId}\u0000${r.productId}`)
    return rule[way] && peopleFor(rule, [m]).length > 0 && !(snooze && repeatSnoozed(snooze, r.level, now))
  })
  const bells = new Map(members.map((m) => [m.userId, listFor(m, 'inApp')] as const).filter(([, list]) => list.length))
  // One mail per address, also when two members share it.
  const mails = new Map<string, SupplyStatus[]>()
  for (const m of members) if (m.email && !mails.has(m.email)) { const list = listFor(m, 'email'); if (list.length) mails.set(m.email, list) }
  const hookRows = s.webhookId ? rows.filter((r) => s.levels[r.level as AlertLevel].webhook) : []
  const read = hookRows.length ? await readHook(s.webhookId) : { hook: null, problem: null }

  const row = { kind: 'DIGEST' as const, repeat: true, dayKey, level: rows[0]!.level as AlertLevel }
  const won = await claimDeliveries([
    ...[...bells.keys()].map((recipient): Claim => ({ ...row, channel: 'IN_APP', recipient })),
    ...[...mails.keys()].map((recipient): Claim => ({ ...row, channel: 'EMAIL', recipient })),
    ...(hookRows.length ? [{ ...row, channel: 'WEBHOOK', recipient: s.webhookId!, ...(read.problem ? { status: 'SKIPPED', skipReason: read.problem } : {}) } as Claim] : []),
  ])
  if (won.length === 0) return bells.size || mails.size || hookRows.length ? { result: 'already-sent' } : nothing('Nobody hears about these levels.')

  const out = { result: 'sent' as const, skus: rows.length, inApp: 0, emails: 0, webhook: null as 'SENT' | 'FAILED' | 'SKIPPED' | null, failed: 0 }
  const biz = won.some((r) => r.channel !== 'IN_APP') ? await businessName() : null
  const often = s.repeat === 'DAILY_OUT' ? 'each day while a SKU is Out' : 'each Monday while a SKU is Out, Critical or Low'
  const inApp = won.filter((r) => r.channel === 'IN_APP')
  if (inApp.length) {
    await prisma.notification.createMany({
      data: inApp.map((r) => {
        const list = bells.get(r.recipient)!
        return {
          userId: r.recipient, type: SUPPLY_LEVEL_NOTIFICATION_TYPE, severity: SEVERITY_OF[list[0]!.level as AlertLevel], title: stillWords(list),
          body: `${list.slice(0, 5).map((x) => x.name?.trim() || x.sku).join(' · ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`,
          href: SUPPLY_DESK_PATH, meta: { deliveryId: r.id, repeat: s.repeat, day: dayKey, skus: list.slice(0, 50).map((x) => x.sku) } as object,
        }
      }),
    })
    await mark(inApp.map((r) => r.id), { status: 'SENT' })
    out.inApp = inApp.length
  }
  for (const r of won.filter((x) => x.channel === 'EMAIL')) {
    const list = mails.get(r.recipient)!
    const lines = list.slice(0, REPEAT_LINES).map((x): ChangeLine => ({
      sku: x.sku, name: x.name, change: `Still ${SUPPLY_LEVEL_WORDS[x.level]}`, detail: laneWords(x), next: x.next.words, page: x.next.page,
      link: businessWebLink(x.next.href ?? supplyHref(x.next.page ?? 'stock', { productId: x.productId, sku: x.sku })),
    }))
    const desk = businessWebLink(SUPPLY_DESK_PATH)
    const rest = list.length > lines.length ? `+ ${list.length - lines.length} more in the Supply desk` : 'All of them stand in the Supply desk'
    const footer = `You get this ${often}. Change it in Nexus › Settings › Notifications (${biz!.name}).`
    const o: Outcome = biz!.problem ? { status: 'FAILED', error: biz!.problem } : await sendOneEmail(r.recipient, {
      from: biz!.from, subject: `${biz!.name} · ${stillWords(list)}`, tag: 'supply-repeat',
      html: mailFrame(stillWords(list), `${lines.map(changeHtml).join('\n')}<p style="margin:16px 0 0">${esc(rest)}${desk ? `: <a href="${esc(desk)}">Open the Supply desk</a>` : ''}</p>`, footer),
      text: `${stillWords(list)}\n\n${lines.map(changeText).join('\n\n')}\n\n${rest}${desk ? `: ${desk}` : ''}\n\n${footer}`,
    })
    await mark([r.id], o)
    if (o.status === 'SENT') out.emails++
    else if (o.status === 'FAILED') out.failed++
  }
  const post = won.find((x) => x.channel === 'WEBHOOK')
  if (post && post.status === 'SKIPPED') out.webhook = 'SKIPPED'
  else if (post && read.hook) {
    const body = {
      event: 'supply.repeat', deliveryId: post.id, business: biz!.name, day: dayKey, repeat: s.repeat, total: hookRows.length, url: businessWebLink(SUPPLY_DESK_PATH),
      skus: hookRows.slice(0, 200).map((x) => ({ sku: x.sku, title: x.name ?? x.sku, level: x.level, next: { words: x.next.words, page: x.next.page ? x.next.page.toUpperCase() : null } })),
    }
    const h = await postWithTries(read.hook, body)
    await mark([post.id], { status: h.ok ? 'SENT' : 'FAILED', attempts: h.attempts, answerStatus: h.answerStatus, answerMs: h.answerMs, error: h.error })
    out.webhook = h.ok ? 'SENT' : 'FAILED'
    if (!h.ok) { out.failed++; await tellWebhookFailed(read.hook, h, members) }
  }
  return out
}

/** One cron tick for the business in context: release what quiet hours held, then the digest and the repeat when they are due. */
export async function supplyAlertsTick(): Promise<string> {
  if (supplyAlertsDisabled()) return 'supply alerts off'
  const view = await readSupplyAlertSettings()
  const released = await releaseHeldAlerts(view.settings)
  const digest = await sendSupplyDigest({ settings: view.settings })
  const repeat = await sendSupplyRepeats(view)
  return `released=${released.released} sent=${released.sent} failed=${released.failed} digest=${digest.result} repeat=${repeat.result}`
}

// ── Send a test (X15 / X17) ─────────────────────────────────────────────────────────────────────────────────────

/** POST …/supply-alerts/test: one signed test POST to the alerts' webhook (one try). `pressId` = the Idempotency-Key. */
export async function sendSupplyAlertTest(pressId: string): Promise<{ delivery: { id: string; status: string; attempts: number; answerStatus: number | null; answerMs: number | null; error: string | null } }> {
  if (supplyAlertsDisabled()) throw new SupplyAlertError(503, 'SUPPLY_ALERTS_OFF', 'Supply alerts are switched off on this server. Nothing was sent.')
  const s = (await readSupplyAlertSettings()).settings
  if (!s.webhookId) throw new SupplyAlertError(409, 'NO_WEBHOOK', 'Pick a webhook for the alerts first (Settings › Webhooks). Nothing was sent.')
  const { hook, problem } = await readHook(s.webhookId)
  if (!hook) throw new SupplyAlertError(409, 'WEBHOOK_UNUSABLE', `${problem} Nothing was sent.`)
  const dayKey = dayKeyIn(deps.now(), s.timeZone)
  const [row] = await claimDeliveries([{ kind: 'TEST', channel: 'WEBHOOK', recipient: s.webhookId, dayKey, pressId }])
  const view = (r: { id: string; status: string; attempts: number; answerStatus: number | null; answerMs: number | null; error: string | null }) =>
    ({ delivery: { id: r.id, status: r.status, attempts: r.attempts, answerStatus: r.answerStatus, answerMs: r.answerMs, error: r.error } })
  if (!row) {
    const existing = await prisma.supplyAlertDelivery.findFirst({ where: { kind: 'TEST', dedupeKey: deliveryDedupeKey({ kind: 'TEST', dayKey, pressId }), channel: 'WEBHOOK' } })
    if (!existing) throw new SupplyAlertError(409, 'BUSY', 'This test is being sent. Try again in a moment.')
    return view(existing)
  }
  const biz = await businessName()
  const h = await postWithTries(hook, { event: 'supply.test', deliveryId: row.id, business: biz.name, at: deps.now().toISOString(), words: 'A test from Nexus low-stock alerts. Nothing changed.' }, 1)
  await mark([row.id], { status: h.ok ? 'SENT' : 'FAILED', attempts: h.attempts, answerStatus: h.answerStatus, answerMs: h.answerMs, error: h.error })
  return view({ id: row.id, status: h.ok ? 'SENT' : 'FAILED', attempts: h.attempts, answerStatus: h.answerStatus, answerMs: h.answerMs, error: h.error })
}
