/**
 * Ads settings › Trust: is it the same in Nexus and at Amazon. The list by name with what each side holds, what was put right in the last
 * days, and when everything was last compared. Three writes, all inside Nexus: compare all now (it reads Amazon in the background), take
 * the value of the shop, and take that back. Nothing here sends a change to a shop.
 */
import type { AdsDiffer, AdsDifferWhy, AdsLaunchCheck, AdsTakeAnswer, AdsTrustAnswer } from '@nexus/shared/ads-settings'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../../db.js'
import type { DriftClass } from '../../ads-core/drift.js'
import { currencyOf } from '../places/amazon.js'
import { marketCurrencyRows } from '../../pim/market-currency.js'
import { pendingWriteFieldsByEntity, type AdEntityType } from '../ads-mutation.service.js'
import { liveWritesAuditUser } from '../campaign-settings.service.js'
import { peopleOf } from '../today/people.js'

export const COMPARE_JOB = 'ads-structural-reconcile'
const DAYS = 7, MOST = 500, STALE_MS = 13 * 3_600_000, RUN_MS = 45 * 60_000, TAKE = 'take_shop_value'
const WHY: Record<DriftClass, AdsDifferWhy> = { EXTERNAL_CHANGE: 'theirs', WRITE_FAILED: 'not_taken', WRITE_PENDING: 'on_way', WRITE_LAG: 'on_way' }
const KIND: Readonly<Record<string, AdsDiffer['kind']>> = { CAMPAIGN: 'campaign', AD_GROUP: 'group', AD_TARGET: 'keyword', PRODUCT_AD: 'ad' }

/** The numbers of a comparison from the one line its run keeps ("campaigns=40 entities=900 … bidsDiffer=12"). Pure. */
export function numbersOf(summary: string | null): { campaigns: number | null; values: number | null; bids: number | null } {
  const at = (key: string) => { const m = new RegExp(`(?:^|\\s)${key}=(\\d+)`).exec(summary ?? ''); return m ? Number(m[1]) : null }
  return { campaigns: at('campaigns'), values: at('entities'), bids: at('bidsDiffer') }
}

/**
 * The open differences by their reason, one for each thing and value: two reads can say the same one with another word (`state`, `status`),
 * and the top bar must count what the list shows.
 */
export async function openDiffers(): Promise<{ open: number; byClassification: Record<string, number> }> {
  const rows = await prisma.adDrift.findMany({ where: { resolvedAt: null }, orderBy: { firstDetectedAt: 'desc' }, select: { entityType: true, entityId: true, field: true, classification: true } }), seen = new Set<string>(), by: Record<string, number> = {}
  for (const r of rows) { const key = `${r.entityType}|${r.entityId}|${columnOf(r.field)}`; if (!seen.has(key)) { seen.add(key); by[r.classification] = (by[r.classification] ?? 0) + 1 } }
  return { open: seen.size, byClassification: by }
}

// ── the value of the shop, as Nexus keeps it ─────────────────────────────

const STATES = ['ENABLED', 'PAUSED', 'ARCHIVED'], STRATEGIES = ['LEGACY_FOR_SALES', 'AUTO_FOR_SALES', 'MANUAL']
/** The comparison says `state` or `status` for the same column. */
const columnOf = (field: string): string => (field === 'state' ? 'status' : field)
/**
 * What "Take theirs" writes for a line, or null when it cannot. The comparison keeps names in small letters, so a name is never taken from
 * it; a group of a campaign (portfolio) is put right by the comparison itself. Pure.
 */
export function takenValue(entityType: string, field: string, shop: string | null): { column: 'status' | 'dailyBudget' | 'biddingStrategy'; value: string | number } | null {
  const column = columnOf(field)
  if (shop === null || !(entityType in KIND)) return null
  if (column === 'status') { const v = shop.toUpperCase(); return STATES.includes(v) ? { column, value: v } : null }
  if (entityType !== 'CAMPAIGN') return null
  if (column === 'dailyBudget') { const v = Number(shop); return Number.isFinite(v) && v > 0 ? { column, value: v } : null }
  if (column === 'biddingStrategy') { const v = shop.toUpperCase(); return STRATEGIES.includes(v) ? { column, value: v } : null }
  return null
}

type Drift = Awaited<ReturnType<typeof prisma.adDrift.findMany>>[number]
interface Place { campaign: { id: string; name: string } | null; market: string | null; name: string | null }
async function placesOf(rows: readonly Drift[]): Promise<Map<string, Place>> {
  const ids = (type: string) => [...new Set(rows.filter((r) => r.entityType === type).map((r) => r.entityId))], out = new Map<string, Place>(), camp = { select: { id: true, name: true, marketplace: true } } as const
  const [campaigns, groups, targets, ads] = await Promise.all([
    prisma.campaign.findMany({ where: { id: { in: ids('CAMPAIGN') } }, select: { id: true, name: true, marketplace: true } }),
    prisma.adGroup.findMany({ where: { id: { in: ids('AD_GROUP') } }, select: { id: true, name: true, campaign: camp } }),
    prisma.adTarget.findMany({ where: { id: { in: ids('AD_TARGET') } }, select: { id: true, expressionValue: true, adGroup: { select: { campaign: camp } } } }),
    prisma.adProductAd.findMany({ where: { id: { in: ids('PRODUCT_AD') } }, select: { id: true, sku: true, asin: true, adGroup: { select: { campaign: camp } } } }),
  ])
  const put = (type: string, id: string, name: string | null, c: { id: string; name: string; marketplace: string | null } | null | undefined) => out.set(`${type}|${id}`, { name, campaign: c ? { id: c.id, name: c.name } : null, market: c?.marketplace ?? null })
  for (const c of campaigns) put('CAMPAIGN', c.id, c.name, c)
  for (const g of groups) put('AD_GROUP', g.id, g.name, g.campaign)
  for (const t of targets) put('AD_TARGET', t.id, t.expressionValue, t.adGroup?.campaign)
  for (const a of ads) put('PRODUCT_AD', a.id, a.sku ?? a.asin, a.adGroup?.campaign)
  return out
}

/** The last "Take theirs" of each line, by the line's id; a value that was put back since has none. */
async function takenBy(rows: readonly Drift[]): Promise<Map<string, { userId: string | null; at: Date; before: unknown; after: unknown }>> {
  if (!rows.length) return new Map()
  const log = await prisma.auditLog.findMany({ where: { entityType: 'AdDrift', entityId: { in: rows.map((r) => r.id) }, action: { in: [TAKE, `${TAKE}_back`] } }, orderBy: { createdAt: 'asc' }, select: { entityId: true, action: true, userId: true, createdAt: true, before: true, after: true } }), out = new Map<string, { userId: string | null; at: Date; before: unknown; after: unknown }>()
  for (const l of log) if (l.action === TAKE) out.set(l.entityId, { userId: l.userId, at: l.createdAt, before: l.before, after: l.after }); else out.delete(l.entityId)
  return out
}

export async function readTrust(now = new Date()): Promise<AdsTrustAnswer> {
  const since = new Date(now.getTime() - DAYS * 86_400_000), [last, ended, open, closed, launches, currencies] = await Promise.all([
    prisma.cronRun.findFirst({ where: { jobName: COMPARE_JOB }, orderBy: { startedAt: 'desc' } }), prisma.cronRun.findFirst({ where: { jobName: COMPARE_JOB, status: 'SUCCESS', finishedAt: { not: null } }, orderBy: { startedAt: 'desc' } }),
    prisma.adDrift.findMany({ where: { resolvedAt: null }, orderBy: { firstDetectedAt: 'desc' }, take: MOST }), prisma.adDrift.findMany({ where: { resolvedAt: { gte: since } }, orderBy: { resolvedAt: 'desc' }, take: MOST }), lastLaunches(), marketCurrencyRows('AMAZON'),
  ])
  const all = [...open, ...closed], [places, taken] = await Promise.all([placesOf(all), takenBy(closed)]), who = await peopleOf([...taken.values()].map((t) => (t.userId ? `user:${t.userId}` : null)))
  const line = (r: Drift): AdsDiffer => {
    const p = places.get(`${r.entityType}|${r.entityId}`), market = r.marketplace ?? p?.market ?? null, why = WHY[r.classification as DriftClass] ?? 'theirs', money = r.field === 'dailyBudget', cents = (v: string | null) => (v === null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100)), t = r.resolvedAt ? taken.get(r.id) : undefined
    // Taken by a person and not changed by a later read: the same moment, give or take the save itself.
    const byPerson = !!t && Math.abs(t.at.getTime() - r.resolvedAt!.getTime()) < 60_000
    return {
      id: r.id, kind: KIND[r.entityType] ?? 'keyword', name: p?.name ?? r.entityName ?? r.externalId ?? r.entityId, campaign: p?.campaign ?? null, market, field: columnOf(r.field) === 'status' ? 'state' : r.field, nexus: money ? null : r.ourValue, shop: money ? null : r.amazonValue, currency: money ? (market ? currencyOf('AMAZON', market, currencies) : null) ?? 'EUR' : null,
      ...(money ? { nexusCents: cents(r.ourValue), shopCents: cents(r.amazonValue) } : {}), why, since: r.firstDetectedAt.toISOString(), seenAt: r.lastDetectedAt.toISOString(), needs: why !== 'on_way', canTake: !r.resolvedAt && why !== 'on_way' && takenValue(r.entityType, r.field, r.amazonValue) !== null,
      doneAt: r.resolvedAt?.toISOString() ?? null, by: byPerson ? who(t!.userId ? `user:${t!.userId}` : null) ?? 'A person' : null, canBack: byPerson,
    }
  }
  // Two reads can say the same difference with another word for the state: one line for a thing and its value.
  const once = (rows: AdsDiffer[], of: readonly Drift[]) => { const seen = new Set<string>(); return rows.filter((r, i) => { const key = `${of[i]!.entityType}|${of[i]!.entityId}|${r.field}`; if (seen.has(key)) return false; seen.add(key); return true }) }
  const nowRows = once(open.map(line), open), running = last?.status === 'RUNNING' && now.getTime() - last.startedAt.getTime() < RUN_MS
  return {
    compared: { state: !ended ? 'never' : now.getTime() - ended.finishedAt!.getTime() > STALE_MS ? 'old' : 'fresh', running, at: ended?.finishedAt?.toISOString() ?? null, startedAt: running ? last!.startedAt.toISOString() : null, failed: last?.status === 'FAILED' ? last.errorMessage ?? 'The comparison did not come to its end.' : null, ...numbersOf(ended?.outputSummary ?? null) },
    now: nowRows, done: once(closed.map(line), closed), launches, days: DAYS,
  }
}
async function lastLaunches(): Promise<AdsLaunchCheck[]> {
  const rows = await prisma.advertisingActionLog.findMany({ where: { actionType: 'launch_verification' }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, entityId: true, createdAt: true, payloadAfter: true } })
  const ids = rows.map((r) => { const own = (r.payloadAfter as { campaignIds?: unknown } | null)?.campaignIds; return Array.isArray(own) && own.length ? (own as string[]) : [r.entityId] }), names = new Map((await prisma.campaign.findMany({ where: { id: { in: ids.flat() } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
  return rows.map((r, i) => { const a = (r.payloadAfter ?? {}) as Record<string, unknown>, n = (k: string) => (typeof a[k] === 'number' ? (a[k] as number) : 0); return { id: r.id, at: r.createdAt.toISOString(), name: names.get(ids[i]![0]!) ?? 'New campaigns', campaigns: ids[i]!.length, verified: n('verified'), differs: n('mismatch'), notTaken: n('notPushed') + n('missingOnAmazon'), notKnown: n('uncovered'), ok: a.ok === true } })
}

// ── compare all now ───────────────────────────────────────────────────

/**
 * Starts the comparison in the background and answers at once. One at a time for a business: the press makes the row of the run itself,
 * under a lock, so a second press at the same moment finds it. It repairs nothing.
 */
export async function startCompare(run: (runId: string) => Promise<void>, now = new Date()): Promise<{ started: boolean }> {
  const id = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([COMPARE_JOB, workspaceIdForQuery()])}, 0))`
    const going = await tx.cronRun.findFirst({ where: { jobName: COMPARE_JOB, status: 'RUNNING', startedAt: { gte: new Date(now.getTime() - RUN_MS) } }, select: { id: true } })
    return going ? null : (await tx.cronRun.create({ data: { jobName: COMPARE_JOB, status: 'RUNNING', triggeredBy: 'manual' }, select: { id: true } })).id
  })
  if (!id) return { started: false }
  // The run writes its own end, also a bad one. One that never began would say "running" until its time is over.
  void run(id).catch((e: unknown) => prisma.cronRun.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'FAILED', finishedAt: new Date(), errorMessage: e instanceof Error ? e.message : String(e) } })).catch(() => undefined)
  return { started: true }
}

// ── take theirs, take back ─────────────────────────────────────────────

const refuse = (id: string, error: string) => ({ id, ok: false, error })
async function writeLocal(entityType: string, id: string, data: Record<string, unknown>): Promise<void> {
  const args = { where: { id }, data } as never
  if (entityType === 'CAMPAIGN') await prisma.campaign.update(args)
  else if (entityType === 'AD_GROUP') await prisma.adGroup.update(args)
  else if (entityType === 'PRODUCT_AD') await prisma.adProductAd.update(args)
  else await prisma.adTarget.update(args)
}
async function heldNow(entityType: string, id: string, column: string): Promise<string | null | undefined> {
  const args = { where: { id }, select: { [column]: true } } as never
  const row = (entityType === 'CAMPAIGN' ? await prisma.campaign.findUnique(args) : entityType === 'AD_GROUP' ? await prisma.adGroup.findUnique(args) : entityType === 'PRODUCT_AD' ? await prisma.adProductAd.findUnique(args) : await prisma.adTarget.findUnique(args)) as Record<string, unknown> | null
  return row ? (row[column] == null ? null : String(row[column])) : undefined
}
const same = (a: string | null | undefined, b: string | number | null | undefined) => a != null && b != null && (a.toUpperCase() === String(b).toUpperCase() || (a !== '' && Number(a) === Number(b)))
async function log(userId: string | null, id: string, action: string, before: unknown, after: unknown): Promise<void> { await prisma.auditLog.create({ data: { userId, entityType: 'AdDrift', entityId: id, action, before: before as never, after: after as never } }) }

/** `seen`: the value of the shop the person saw; another one since then is not taken behind their back. Only the copy in Nexus changes. */
export async function takeTheirs(items: ReadonlyArray<{ id: string; seen: string | null }>, actor: string | undefined): Promise<AdsTakeAnswer> {
  const userId = liveWritesAuditUser(actor), rows = new Map((await prisma.adDrift.findMany({ where: { id: { in: items.map((i) => i.id) } } })).map((r) => [r.id, r])), results: AdsTakeAnswer['results'] = []
  for (const { id, seen } of items) {
    const r = rows.get(id), to = r ? takenValue(r.entityType, r.field, r.amazonValue) : null
    if (!r) { results.push(refuse(id, 'This line is gone. Read the list again.')); continue }
    if (r.resolvedAt) { results.push(refuse(id, 'It is the same already.')); continue }
    if (!to) { results.push(refuse(id, 'Nexus cannot take this value by itself. Open the campaign.')); continue }
    if (!same(r.amazonValue, seen)) { results.push(refuse(id, 'The value at the shop changed again. Read the list again.')); continue }
    if ((await pendingWriteFieldsByEntity(r.entityType as AdEntityType, [to.column, r.field])).has(r.entityId)) { results.push(refuse(id, 'A change of this value is on its way to the shop. Wait until it arrived, or stop it.')); continue }
    const had = await heldNow(r.entityType, r.entityId, to.column)
    if (had === undefined) { results.push(refuse(id, 'It is not in Nexus any more.')); continue }
    try { await writeLocal(r.entityType, r.entityId, { [to.column]: to.value }); await log(userId, id, TAKE, { [to.column]: had }, { [to.column]: to.value }); await prisma.adDrift.updateMany({ where: { entityType: r.entityType, entityId: r.entityId, field: { in: to.column === 'status' ? ['state', 'status'] : [r.field] }, resolvedAt: null }, data: { resolvedAt: new Date() } }); results.push({ id, ok: true }) } catch (e) { results.push(refuse(id, e instanceof Error ? e.message : String(e))) }
  }
  return { results }
}
/** Puts back what "Take theirs" replaced in Nexus; the two then differ again, and the list says so. */
export async function takeBack(ids: readonly string[], actor: string | undefined): Promise<AdsTakeAnswer> {
  const userId = liveWritesAuditUser(actor), rows = await prisma.adDrift.findMany({ where: { id: { in: [...ids] } } }), taken = await takenBy(rows), results: AdsTakeAnswer['results'] = []
  for (const id of ids) {
    const r = rows.find((x) => x.id === id), t = taken.get(id), [column, value] = Object.entries((t?.before ?? {}) as Record<string, string | null>)[0] ?? []
    if (!r || !t || !column || value == null) { results.push(refuse(id, 'There is nothing to take back.')); continue }
    if (!same(await heldNow(r.entityType, r.entityId, column), Object.values((t.after ?? {}) as Record<string, string | number>)[0])) { results.push(refuse(id, 'The value in Nexus changed since then, so it stays.')); continue }
    try { await writeLocal(r.entityType, r.entityId, { [column]: column === 'dailyBudget' ? Number(value) : value }); await log(userId, id, `${TAKE}_back`, t.after, t.before); await prisma.adDrift.update({ where: { id }, data: { resolvedAt: null } }); results.push({ id, ok: true }) } catch (e) { results.push(refuse(id, e instanceof Error ? e.message : String(e))) }
  }
  return { results }
}
