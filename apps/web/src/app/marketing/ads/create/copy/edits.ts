/**
 * What a person changes in a copy before it is built: how to change the plan, how to put one change back, how to say it. Pure.
 *
 * The plan belongs to the server. The page sends which campaigns, how, and these changes; the server builds the plan again from
 * the account of that moment, puts the changes on it, and asks the same questions of the result. So nothing here can walk past
 * a check, and what is added is looked at like what is copied.
 */
import { money } from '../../campaigns/_manager/format'

// ── the shapes of `blueprints/plan-preview` ─────────────────────────────────

export interface PlacementBid { placement: string; percentage: number }
export interface Rival { campaignName: string; campaignId: string }
export interface PlanTarget { id: string; expression: string; expressionType: string; kind: string; bidCents: number | null; isNegative: boolean; negativeLevel: string | null; autoClause?: string | null; conflictsWith?: Rival[] }
export interface PlanAdGroup { id: string; name: string; defaultBidCents: number | null; asins: string[]; targets: PlanTarget[] }
export interface PlanCampaign { id: string; role: string; name: string; dailyBudget: number | null; targetingType: 'AUTO' | 'MANUAL'; biddingStrategy: string | null; placementBidding: PlacementBid[]; adGroups: PlanAdGroup[] }
export interface PlanTotals { campaigns: number; adGroups: number; positives: number; negatives: number; productAds: number; dailyBudgetTotal: number }
export interface PlanConflict { expression: string; existing: Rival[]; resolution: 'UNRESOLVED' | 'SKIPPED' | 'ACCEPTED' }
export interface Plan { productToken: string; allowed: boolean; blockers: string[]; warnings: string[]; conflicts: PlanConflict[]; totals: PlanTotals; excluded: { keywords: number; negatives: number; productTargets: number; autoClauses: number }; campaigns: PlanCampaign[] }
export interface PlanAnswer {
  /** Before the changes: its ids stay, so a line that is left out can be seen and put back. */
  plan: Plan
  /** After them, when there are any: its numbers and its stops are the ones of the start. */
  edited?: Plan
  source: { orphanedInSource: number }
  renames: Array<{ from: string; to: string }>
  /** Old campaigns that do not bid "down only". Their copies do. */
  otherBidding?: string[]
  /** The market has other money: the plan counts with the last rate Nexus has, and the start needs a yes to a rate. */
  money?: { from: string | null; to: string; rate: number | null; asOf: string | null } | null
}
export const verdictOf = (p: PlanAnswer | null): Plan | null => (p ? p.edited ?? p.plan : null)

export interface Added { adGroupId: string; expression: string; expressionType: string; kind?: string; isNegative?: boolean; bidCents?: number | null }
/** Every change, by the id the plan gives a thing. This is all the page sends of the look. */
export interface PlanEdits {
  removedCampaigns?: string[]; removedAdGroups?: string[]; removedTargets?: string[]
  renamedCampaigns?: Array<{ id: string; name: string }>; renamedAdGroups?: Array<{ id: string; name: string }>
  campaignBudgets?: Array<{ id: string; dailyBudget: number }>; adGroupBids?: Array<{ id: string; defaultBidCents: number }>; targetBids?: Array<{ id: string; bidCents: number }>
  addedTargets?: Added[]
  targetExpressions?: Array<{ id: string; expression: string }>; targetMatchTypes?: Array<{ id: string; expressionType: string }>
  campaignPlacements?: Array<{ id: string; placementBidding: PlacementBid[] }>
  adGroupAsins?: Array<{ id: string; asins: string[] }>
}
type Keyed = 'renamedCampaigns' | 'renamedAdGroups' | 'campaignBudgets' | 'adGroupBids' | 'targetBids' | 'targetExpressions' | 'targetMatchTypes' | 'campaignPlacements' | 'adGroupAsins'
type Ids = 'removedCampaigns' | 'removedAdGroups' | 'removedTargets'

/** Write one change; one of before for the same thing goes away. */
export const setKeyed = <K extends Keyed>(e: PlanEdits, key: K, entry: NonNullable<PlanEdits[K]>[number]): PlanEdits => ({ ...e, [key]: [...((e[key] ?? []) as Array<{ id: string }>).filter((x) => x.id !== entry.id), entry] })
export function clearKeyed(e: PlanEdits, key: Keyed, id: string): PlanEdits {
  const list = ((e[key] ?? []) as Array<{ id: string }>).filter((x) => x.id !== id), next = { ...e, [key]: list }
  if (!list.length) delete next[key]
  return next
}
/** Leave things out, or put them back. */
export function setOut(e: PlanEdits, key: Ids, ids: readonly string[], out: boolean): PlanEdits {
  const now = new Set(e[key] ?? [])
  for (const id of ids) { if (out) now.add(id); else now.delete(id) }
  const next = { ...e, [key]: [...now] }
  if (!now.size) delete next[key]
  return next
}

// ── what the person looks at ─────────────────────────────────────────────────

export type Decided = Record<string, 'skip' | 'accept'>
export interface Line {
  /** The plan's id, or `add:<ad group>:<n>` for a word of the person's own. */
  id: string
  campaignId: string; campaignName: string; adGroupId: string; adGroupName: string
  text: string; match: string; kind: string; auto: string | null; blocks: boolean
  bidCents: number | null
  /** Its own bid, or the one of its ad group. */
  paysCents: number | null
  out: boolean; changed: boolean; added: boolean
  /** Campaigns of this product that bid on it already. */
  rivals: Rival[] | null
  decided: 'skip' | 'accept' | undefined
}
export interface GroupLook { id: string; name: string; bidCents: number | null; asins: string[]; /** Itself, or its campaign. */ out: boolean; own: boolean; lines: Line[] }
export interface CampaignLook { id: string; from: string; name: string; budget: number; places: PlacementBid[]; auto: boolean; out: boolean; groups: GroupLook[] }
export interface Look { campaigns: CampaignLook[]; lines: Line[] }
const byId = <T extends { id: string }>(list: T[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]))

/**
 * The plan with the changes on it. What is left out stays, and can be put back; numbers come from the server's own plan.
 * A word that was written or added is only in the server's second plan, so its rivals come from there (`found`).
 */
export function lookOf(a: PlanAnswer, e: PlanEdits, decided: Decided): Look {
  const outC = new Set(e.removedCampaigns ?? []), outG = new Set(e.removedAdGroups ?? []), outT = new Set(e.removedTargets ?? [])
  const nameC = byId(e.renamedCampaigns), nameG = byId(e.renamedAdGroups), day = byId(e.campaignBudgets), bidG = byId(e.adGroupBids), bidT = byId(e.targetBids), text = byId(e.targetExpressions), match = byId(e.targetMatchTypes), places = byId(e.campaignPlacements), asins = byId(e.adGroupAsins)
  const found = new Map((a.edited?.conflicts ?? []).map((c) => [c.expression.toLowerCase(), c.existing])), lines: Line[] = []
  const campaigns = a.plan.campaigns.map((c, i): CampaignLook => {
    const out = outC.has(c.id), name = nameC.get(c.id)?.name ?? c.name
    const groups = c.adGroups.map((g): GroupLook => {
      const gone = out || outG.has(g.id), gName = nameG.get(g.id)?.name ?? g.name, pays = bidG.get(g.id)?.defaultBidCents ?? g.defaultBidCents
      const base = { campaignId: c.id, campaignName: name, adGroupId: g.id, adGroupName: gName }
      const mine = g.targets.map((t): Line => {
        const words = text.get(t.id)?.expression ?? t.expression, bidCents = bidT.get(t.id)?.bidCents ?? t.bidCents, rivals = text.has(t.id) ? found.get(words.toLowerCase()) ?? null : t.conflictsWith?.length ? t.conflictsWith : null
        return { ...base, id: t.id, text: words, match: match.get(t.id)?.expressionType ?? t.expressionType, kind: t.kind, auto: t.autoClause ?? null, blocks: t.isNegative, bidCents, paysCents: bidCents ?? pays, out: gone || outT.has(t.id), changed: text.has(t.id) || match.has(t.id) || bidT.has(t.id), added: false, rivals, decided: rivals ? decided[words.toLowerCase()] : undefined }
      })
      ;(e.addedTargets ?? []).filter((x) => x.adGroupId === g.id).forEach((x, n) => {
        const rivals = x.isNegative ? null : found.get(x.expression.toLowerCase()) ?? null
        mine.push({ ...base, id: `add:${g.id}:${n}`, text: x.expression, match: x.expressionType, kind: x.kind ?? 'KEYWORD', auto: null, blocks: !!x.isNegative, bidCents: x.bidCents ?? null, paysCents: x.bidCents ?? pays, out: gone, changed: true, added: true, rivals, decided: rivals ? decided[x.expression.toLowerCase()] : undefined })
      })
      lines.push(...mine)
      return { id: g.id, name: gName, bidCents: pays, asins: asins.get(g.id)?.asins ?? g.asins, out: gone, own: outG.has(g.id), lines: mine }
    })
    return { id: c.id, from: a.renames[i]?.from ?? '', name, budget: day.get(c.id)?.dailyBudget ?? c.dailyBudget ?? 0, places: places.get(c.id)?.placementBidding ?? c.placementBidding ?? [], auto: c.targetingType === 'AUTO', out, groups }
  })
  return { campaigns, lines }
}

// ── one line ─────────────────────────────────────────────────────────────────

/** Amazon takes a blocked word as exact or phrase only. */
export const matchFor = (l: Pick<Line, 'blocks'>, m: string): string => (l.blocks && m === 'BROAD' ? 'PHRASE' : m)
/** A word of the person's own is written where it stands; a copied one gets a change of its own. */
export function putLine(e: PlanEdits, l: Line, p: { text?: string; match?: string; bidCents?: number }): PlanEdits {
  const m = p.match && matchFor(l, p.match)
  if (l.added) {
    const n = Number(l.id.split(':').at(-1)); let at = -1
    return { ...e, addedTargets: (e.addedTargets ?? []).map((x) => (x.adGroupId === l.adGroupId && ++at === n ? { ...x, ...(p.text != null ? { expression: p.text } : {}), ...(m ? { expressionType: m } : {}), ...(p.bidCents != null ? { bidCents: p.bidCents } : {}) } : x)) }
  }
  let next = e
  if (p.text != null) next = setKeyed(next, 'targetExpressions', { id: l.id, expression: p.text })
  if (m) next = setKeyed(next, 'targetMatchTypes', { id: l.id, expressionType: m })
  if (p.bidCents != null) next = setKeyed(next, 'targetBids', { id: l.id, bidCents: p.bidCents })
  return next
}
/** Leave lines out, or put them back. A word of the person's own goes away for good: there is nothing to put back. */
export function linesOut(e: PlanEdits, lines: readonly Line[], out: boolean): PlanEdits {
  const next = setOut(e, 'removedTargets', lines.filter((l) => !l.added).map((l) => l.id), out)
  if (!out || !lines.some((l) => l.added)) return next
  const gone = new Set(lines.filter((l) => l.added).map((l) => l.id)), seen = new Map<string, number>()
  const left = (next.addedTargets ?? []).filter((x) => { const n = seen.get(x.adGroupId) ?? 0; seen.set(x.adGroupId, n + 1); return !gone.has(`add:${x.adGroupId}:${n}`) })
  const { addedTargets: _was, ...rest } = next
  return left.length ? { ...rest, addedTargets: left } : rest
}

// ── a word that two campaigns would want ─────────────────────────────────────

/** One for each word, not for each line: the same word often stands in three campaigns, and one answer is for all of them. */
export interface Fight { key: string; text: string; lines: Line[]; rivals: Rival[]; decided: 'skip' | 'accept' | undefined; /** It holds the start. */ open: boolean }
export function fightsOf(look: Look): Fight[] {
  const by = new Map<string, Fight>()
  for (const l of look.lines) {
    if (!l.rivals) continue
    const key = l.text.toLowerCase(), f = by.get(key) ?? { key, text: l.text, lines: [], rivals: l.rivals, decided: l.decided, open: false }
    f.lines.push(l); by.set(key, f)
  }
  for (const f of by.values()) f.open = f.decided !== 'accept' && f.lines.some((l) => !l.out)
  return [...by.values()].sort((a, b) => a.text.localeCompare(b.text))
}
export function decide(e: PlanEdits, decided: Decided, fights: readonly Fight[], as: 'skip' | 'accept' | 'open'): { edits: PlanEdits; decided: Decided } {
  const next = { ...decided }, lines = fights.flatMap((f) => f.lines)
  for (const f of fights) { if (as === 'open') delete next[f.key]; else next[f.key] = as }
  return { edits: linesOut(e, lines, as === 'skip'), decided: next }
}

// ── every change in words ────────────────────────────────────────────────────

export interface Change { key: string; says: string; undo: (e: PlanEdits) => PlanEdits }
const PLACE: Readonly<Record<string, string>> = { PLACEMENT_TOP: 'top', PLACEMENT_REST_OF_SEARCH: 'rest', PLACEMENT_PRODUCT_PAGE: 'product pages' }
export const MATCH: Readonly<Record<string, string>> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' }
/** Built from the changes themselves, so it is right after every new plan, and each one can be taken back alone. */
export function changesOf(plan: Plan, e: PlanEdits, currency: string): Change[] {
  const camps = byId(plan.campaigns), groups = byId(plan.campaigns.flatMap((c) => c.adGroups)), lines = byId(plan.campaigns.flatMap((c) => c.adGroups.flatMap((g) => g.targets)))
  const c = (id: string) => `“${camps.get(id)?.name ?? 'a campaign'}”`, g = (id: string) => `ad group “${groups.get(id)?.name ?? '?'}”`, t = (id: string) => `“${lines.get(id)?.expression ?? 'a line'}”`, m = (v: number | null | undefined) => (v == null ? 'the one of its ad group' : money(v, currency))
  const out = (key: Ids, id: string, says: string): Change => ({ key: `${key}:${id}`, says, undo: (x) => setOut(x, key, [id], false) }), one = (key: Keyed, id: string, says: string): Change => ({ key: `${key}:${id}`, says, undo: (x) => clearKeyed(x, key, id) })
  return [
    ...(e.removedCampaigns ?? []).map((id) => out('removedCampaigns', id, `${c(id)} is not built`)), ...(e.removedAdGroups ?? []).map((id) => out('removedAdGroups', id, `The ${g(id)} is not built`)), ...(e.removedTargets ?? []).map((id) => out('removedTargets', id, `${t(id)} left out`)),
    ...(e.renamedCampaigns ?? []).map((x) => one('renamedCampaigns', x.id, `${c(x.id)} → “${x.name}”`)), ...(e.renamedAdGroups ?? []).map((x) => one('renamedAdGroups', x.id, `The ${g(x.id)} → “${x.name}”`)),
    ...(e.campaignBudgets ?? []).map((x) => one('campaignBudgets', x.id, `Budget of ${c(x.id)} ${m(Math.round((camps.get(x.id)?.dailyBudget ?? 0) * 100))} → ${m(Math.round(x.dailyBudget * 100))}`)),
    ...(e.campaignPlacements ?? []).map((x) => { const on = x.placementBidding.filter((p) => p.percentage > 0); return one('campaignPlacements', x.id, `Places of ${c(x.id)}: ${on.length ? on.map((p) => `${PLACE[p.placement] ?? p.placement} +${p.percentage}%`).join(', ') : 'nothing on top'}`) }),
    ...(e.adGroupBids ?? []).map((x) => one('adGroupBids', x.id, `Start bid of the ${g(x.id)} ${m(groups.get(x.id)?.defaultBidCents)} → ${m(x.defaultBidCents)}`)), ...(e.adGroupAsins ?? []).map((x) => one('adGroupAsins', x.id, `The ${g(x.id)} shows ${x.asins.length} of the products`)),
    ...(e.targetExpressions ?? []).map((x) => one('targetExpressions', x.id, `${t(x.id)} → “${x.expression}”`)), ...(e.targetMatchTypes ?? []).map((x) => one('targetMatchTypes', x.id, `${t(x.id)}: ${MATCH[lines.get(x.id)?.expressionType ?? ''] ?? '?'} → ${MATCH[x.expressionType] ?? x.expressionType}`)), ...(e.targetBids ?? []).map((x) => one('targetBids', x.id, `Bid of ${t(x.id)} ${m(lines.get(x.id)?.bidCents)} → ${m(x.bidCents)}`)),
    ...(e.addedTargets ?? []).map((x): Change => ({ key: `add:${x.adGroupId}:${x.expressionType}:${x.isNegative ? 'n' : 'p'}:${x.expression.toLowerCase()}`, says: `“${x.expression}” ${x.isNegative ? 'blocked in' : 'added to'} the ${g(x.adGroupId)}`, undo: (y) => { const left = (y.addedTargets ?? []).filter((z) => z !== x); const { addedTargets: _a, ...rest } = y; return left.length ? { ...rest, addedTargets: left } : rest } })),
  ]
}
