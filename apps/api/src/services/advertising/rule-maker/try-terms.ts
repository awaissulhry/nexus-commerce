/**
 * The test of an unsaved rule that reads searches: harvest, and negative with its three ways to stop (block what never
 * sold; "Stop waste alone" that blocks; "Stop waste alone" that pauses our own keyword). As try.ts, but these kinds are
 * bound by the ad groups they look in, not by campaigns, and their contexts name them by Amazon's id.
 *
 * The contexts, the parts and the handlers (promote_to_exact, add_negative_exact) in a dry run are the engine's; for "Stop
 * waste alone" the contexts are its safe test and the gate says, as if the rule were on Auto, which changes would still
 * ask. Nothing is written.
 */
import type { RuleStay, RuleTryAnswer, RuleTryInput, RuleTryRefused, RuleTryRow } from '@nexus/shared/ads-rule-maker'
import prisma from '../../../db.js'
import { evaluateConditions } from '../../automation/conditions-tree.js'
import { ACTION_HANDLERS } from '../../automation-rule.service.js'
import { builderLookAdGroupIds, maybeTranslateAdsRule } from '../ads-rule-adapter.service.js'
import { openStopWasteGate, stopWasteParamsOf, type StopWasteParams } from '../ads-graduation-stopwaste.js'
import { settledWhere } from '../ads-settled-window.js'
import { protectedTermHit, type ProtectedTerm } from '../ads-negation-policy.js'
import { missesOf, readChecks, readsOf, type ReadCheck } from './reads.js'
import { remember } from './remember.js'
import { emptyAnswer, marketOf, MOST_ROWS } from './try.js'

/** A search costs the handler more reads than a bid does. */
const MOST_WORKED_OUT = 120
const AT_ONCE = 6
/** A search that goes to very many ad groups takes long; the page waits for this test while a person types. */
const MOST_MS = 4_000
const MOST_PLACES = 6
const TERM_DAYS = 30

interface TermCtx {
  marketplace: string | null
  searchTerm?: { query: string; externalAdGroupId: string | null; spendCents: number; salesCents?: number }
  adTarget?: { id: string; expressionValue?: string; spendCents?: number; salesCents?: number }
  adGroup?: { id: string }
  stopWaste?: { clicks: number; spendCents: number }
}
type Terms = 'keyword-harvesting' | 'negative-targeting'
interface Group { id: string; externalAdGroupId: string | null; name: string; campaign: { name: string; marketplace: string | null } | null }

export async function tryTerms(kind: Terms, input: RuleTryInput): Promise<RuleTryAnswer | RuleTryRefused> {
  const a0 = input.actions[0] as Record<string, unknown>
  const waste = kind === 'negative-targeting' ? stopWasteParamsOf(input.actions) : null
  const days = waste?.windowDays ?? TERM_DAYS
  const nothing = emptyAnswer(kind, days)
  // A paused ad group of a mapping is out on both sides, as the engine reads it (ads-harvest-wire.ts); a pause has no such mark.
  const paused = new Set(groupsOf(a0).filter((g) => g.paused === true).map((g) => String(g.id)))
  const look = builderLookAdGroupIds(a0).filter((id) => waste?.kind === 'PAUSE_KEYWORD' || !paused.has(id))
  if (!look.length) return nothing

  const translated = maybeTranslateAdsRule({ id: 'try', actions: input.actions, conditions: input.conditions })
  if (!translated) return { ok: false, error: 'This rule cannot be tested.' }
  if (translated.untranslatable?.length) return { ok: false, error: 'A check has no number behind it.', metrics: translated.untranslatable }
  const blocks = translated.blocks ?? [{ conditions: translated.conditions, actions: translated.actions }]
  const parts = readChecks(input.conditions, blocks)

  const groups = new Map((await prisma.adGroup.findMany({
    where: { id: { in: [...new Set([...look, ...groupsOf(a0).map((g) => String(g.id))])] } }, select: { id: true, externalAdGroupId: true, name: true, campaign: { select: { name: true, marketplace: true } } },
  })).map((g) => [g.id, g]))
  const byExternal = new Map([...groups.values()].flatMap((g) => (g.externalAdGroupId ? [[g.externalAdGroupId, g] as const] : [])))
  const lookSet = new Set(look)
  const groupOf = (c: TermCtx): Group | undefined => (c.adGroup?.id ? groups.get(c.adGroup.id) : byExternal.get(c.searchTerm?.externalAdGroupId ?? ''))

  const { value: all, at } = waste
    ? await remember(`waste|${waste.kind}|${waste.windowDays}|${waste.minClicks}|${waste.cpaMultiple}|${waste.spendFloorCents}`, async () => (await import('../waste-rules/contexts.js')).buildStopWasteContexts(waste))
    : await remember(kind, async () => { const e = await import('../../../jobs/advertising-rule-evaluator.job.js'); return kind === 'keyword-harvesting' ? e.buildSearchTermConvertingContexts() : e.buildSearchTermWastingContexts() })
  const seen = (all as unknown as TermCtx[]).filter((c) => lookSet.has(groupOf(c)?.id ?? ''))
  const market = marketOf(input.scopeMarketplace)
  const here = seen.filter((c) => !market || c.marketplace === market)
  const fits: Array<{ ctx: TermCtx; part: number }> = [], left: TermCtx[] = []
  for (const ctx of here) {
    const part = blocks.findIndex((b) => evaluateConditions((b.conditions ?? null) as never, ctx))
    if (part < 0) left.push(ctx)
    else fits.push({ ctx, part })
  }
  const spend = (c: TermCtx) => c.searchTerm?.spendCents ?? c.adTarget?.spendCents ?? c.stopWaste?.spendCents ?? 0
  fits.sort((a, b) => spend(b.ctx) - spend(a.ctx))
  const todo = fits.slice(0, MOST_WORKED_OUT)
  const k: Work = { kind, parts, groups, groupOf, action: (translated.actions[0] ?? {}) as Record<string, unknown>, pauses: waste?.kind === 'PAUSE_KEYWORD' }
  const rows = waste ? await wasteRows(input, waste, todo, k) : await termRows(todo, k)
  const change = rows.filter((r) => !r.stays), stay = rows.filter((r) => r.stays)
  const listed = [...change.slice(0, MOST_ROWS), ...stay.slice(0, Math.max(0, MOST_ROWS - change.length))]
  const sales = (c: TermCtx) => c.searchTerm?.salesCents ?? c.adTarget?.salesCents ?? 0
  return {
    ...nothing,
    readAt: new Date(at).toISOString(),
    total: await totalOf(kind, waste, look, [...lookSet].flatMap((id) => groups.get(id)?.externalAdGroupId ?? []), days),
    seen: seen.length, inMarket: here.length, fits: fits.length, workedOut: rows.length, changes: change.length, stays: stay.length,
    noAnswer: stay.filter((r) => r.stays === 'noAnswer').length, asks: change.filter((r) => r.tag === 'asks').length,
    spendCents: fits.reduce((n, f) => n + spend(f.ctx), 0), salesCents: fits.reduce((n, f) => n + sales(f.ctx), 0),
    misses: missesOf(left, parts), rows: listed, more: fits.length - listed.length,
  }
}

const groupsOf = (a0: Record<string, unknown>): Array<{ id?: unknown; paused?: unknown }> =>
  (Array.isArray(a0.mappings) ? a0.mappings : []).flatMap((m: { groups?: unknown }) => (Array.isArray(m?.groups) ? m.groups : []))

/** Everything buyers typed in these ad groups (harvest: not what an exact keyword caught already), or our keywords there. */
async function totalOf(kind: Terms, waste: StopWasteParams | null, look: string[], external: string[], days: number): Promise<number> {
  if (waste?.kind === 'PAUSE_KEYWORD') return prisma.adTarget.count({ where: { adGroupId: { in: look }, isNegative: false, kind: 'KEYWORD', status: 'ENABLED' } })
  if (!external.length) return 0
  const { value } = await remember(`searches|${kind}|${days}|${[...external].sort().join()}`, async () => (await prisma.amazonAdsSearchTerm.groupBy({
    by: ['query', 'adGroupId'],
    where: {
      adGroupId: { in: external }, AND: [settledWhere(days)],
      ...(kind === 'keyword-harvesting' ? { OR: [{ matchType: { in: ['BROAD', 'PHRASE', 'TARGETING_EXPRESSION', 'TARGETING_EXPRESSION_PREDEFINED'] } }, { matchType: null }] } : {}),
    },
  })).length)
  return value
}

interface Work { kind: Terms; parts: ReadCheck[][]; groups: Map<string, Group>; groupOf: (c: TermCtx) => Group | undefined; action: Record<string, unknown>; pauses: boolean }
const ALSO = [{ key: 'Clicks', field: 'searchTerm.clicks' }, { key: 'Spend', field: 'searchTerm.spendCents' }, { key: 'Orders', field: 'searchTerm.orders' }, { key: 'ACOS', field: 'searchTerm.acos' }]
const ALSO_KEYWORD = [{ key: 'Clicks', field: 'adTarget.clicks' }, { key: 'Spend', field: 'adTarget.spendCents' }]

function baseRow({ ctx, part }: { ctx: TermCtx; part: number }, k: Work): RuleTryRow {
  const g = k.groupOf(ctx)
  return {
    id: ctx.adTarget?.id ?? `${ctx.searchTerm?.externalAdGroupId}|${ctx.searchTerm?.query}`, name: ctx.searchTerm?.query ?? ctx.adTarget?.expressionValue ?? '', campaign: g?.campaign?.name ?? null, market: ctx.marketplace, part,
    reads: readsOf(ctx, k.parts, ctx.adTarget ? ALSO_KEYWORD : ALSO),
  }
}

type Outcome = { adGroupId?: string; matchType?: string; level?: string; wouldCreate?: boolean; handover?: boolean; bidEur?: number; skipped?: string; refused?: string; why?: string }
const AS: Readonly<Record<string, 'exact' | 'phrase' | 'product'>> = { EXACT: 'exact', NEGATIVE_EXACT: 'exact', PHRASE: 'phrase', NEGATIVE_PHRASE: 'phrase', ASIN: 'product', PRODUCT: 'product' }

async function termRows(todo: ReadonlyArray<{ ctx: TermCtx; part: number }>, k: Work): Promise<RuleTryRow[]> {
  await import('../automation-action-handlers.js') // registers the handlers
  const type = String(k.action.type ?? '')
  const handler = ACTION_HANDLERS[type] as unknown as (a: unknown, c: unknown, m: unknown) => Promise<{ ok: boolean; error?: string; output?: Record<string, unknown> }>
  const protections: ProtectedTerm[] = k.kind === 'negative-targeting' ? await prisma.adKeywordProtection.findMany({ where: { mode: 'WHITELIST' } }) as never : []
  const out: RuleTryRow[] = [], until = Date.now() + MOST_MS
  for (let i = 0; i < todo.length && (i === 0 || Date.now() < until); i += AT_ONCE) {
    out.push(...await Promise.all(todo.slice(i, i + AT_ONCE).map(async (f): Promise<RuleTryRow> => {
      const base = baseRow(f, k)
      const held = (stays: RuleStay, words?: string): RuleTryRow => ({ ...base, stays, ...(words ? { words } : {}) })
      const hit = protections.length ? protectedTermHit(base.name, null, (protections as Array<ProtectedTerm & { marketplace?: string | null }>).filter((p) => !p.marketplace || p.marketplace === f.ctx.marketplace)) : null
      if (hit) return held('closed', `“${hit.protection.term}” is a protected word.`)
      const res = await handler({ ...k.action }, f.ctx, { dryRun: true, ruleId: 'draft-preview' }).catch(() => null)
      if (!res) return held('closed', 'The engine could not work it out.')
      const o = res.output ?? {}
      if (o.skipped === 'term-filter') return held('filter', String(o.reason ?? ''))
      if (o.refusedBy === 'protectConverting') return held('sold')
      const outcomes = (Array.isArray(o.outcomes) ? o.outcomes : []) as Outcome[]
      const makes = outcomes.filter((x) => x.wouldCreate && !x.handover)
      if (!makes.length) return heldRow(res, o, outcomes, held)
      return {
        ...base,
        goesTo: makes.slice(0, MOST_PLACES).map((x) => { const g = k.groups.get(String(x.adGroupId)); return { adGroup: g?.name ?? '', campaign: g?.campaign?.name ?? '', as: AS[String(x.matchType)] ?? 'exact', ...(x.level === 'CAMPAIGN' ? { whole: true as const } : {}), ...(x.bidEur != null ? { bidCents: Math.round(x.bidEur * 100) } : {}) } }),
        ...(makes.length > MOST_PLACES ? { goesMore: makes.length - MOST_PLACES } : {}),
      }
    })))
  }
  return out
}
/** Nothing would be made: it is there already, there is no price to start from, the Brain decides there, or the engine says no. */
function heldRow(res: { ok: boolean; error?: string }, o: Record<string, unknown>, outcomes: Outcome[], held: (s: RuleStay, w?: string) => RuleTryRow): RuleTryRow {
  const words = (x: Outcome) => `${x.skipped ?? ''} ${x.refused ?? ''}`
  if (outcomes.some((x) => /already|dedupe/i.test(words(x)))) return held('there')
  if (outcomes.some((x) => /measured CPC|no default bid|no bid amount/i.test(words(x)))) return held('noAnswer')
  const first = outcomes.find((x) => x.skipped === 'brain-lever') ?? outcomes[0]
  return held('closed', (first?.skipped === 'brain-lever' ? first.why : first?.refused ?? first?.why ?? first?.skipped) ?? (typeof o.skipped === 'string' ? o.skipped : undefined) ?? (res.ok ? undefined : res.error))
}

async function wasteRows(input: RuleTryInput, waste: StopWasteParams, todo: ReadonlyArray<{ ctx: TermCtx; part: number }>, k: Work): Promise<RuleTryRow[]> {
  const trigger = waste.kind === 'PAUSE_KEYWORD' ? 'TARGET_PERFORMANCE' : 'SEARCH_TERM_WASTING'
  const gate = await openStopWasteGate([{ id: 'preview', actions: input.actions, conditions: input.conditions, trigger }], { asIfAuto: true })
  const out: RuleTryRow[] = []
  // One after the other: the gate counts the day's caps of a product as it goes.
  for (const f of todo) {
    const split = gate ? await gate.split(['preview'], f.ctx) : { ask: [] as Array<{ why: string }> }
    const why = split.ask[0]?.why, g = k.groupOf(f.ctx), base = baseRow(f, k)
    const reads = { ...base.reads, Clicks: f.ctx.stopWaste?.clicks ?? base.reads.Clicks ?? null, Spend: f.ctx.stopWaste ? f.ctx.stopWaste.spendCents / 100 : base.reads.Spend ?? null }
    const asin = /^b0[a-z0-9]{8}$/i.test(base.name.trim())
    out.push({
      ...base, reads,
      ...(k.pauses ? { pauses: true as const } : { goesTo: [{ adGroup: g?.name ?? '', campaign: g?.campaign?.name ?? '', as: asin ? 'product' as const : 'exact' as const }] }),
      ...(why ? { tag: 'asks' as const, words: why } : {}),
    })
  }
  return out
}
