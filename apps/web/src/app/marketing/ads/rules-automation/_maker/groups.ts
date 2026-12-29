/**
 * Ad groups in a harvest or a negative rule: how one is added, what its path is called, and the paths Nexus suggests.
 * Pure, tested in Node. A suggestion only fills the page; the person sees every tick before a save.
 */
import type { RuleAdGroup, RuleCampaign, RuleMakerPlaces } from '@nexus/shared/ads-rule-maker'
import { newKey, type DraftGroup, type DraftPath, type RuleDraft } from './draft'
import type { StopWasteForm } from '../_shared/builder/stopWasteSectionModel'

export interface Known { campaigns: ReadonlyMap<string, RuleCampaign>; groups: ReadonlyMap<string, RuleAdGroup> }
export const known = (p: RuleMakerPlaces | null): Known => ({ campaigns: new Map((p?.campaigns ?? []).map((c) => [c.id, c])), groups: new Map((p?.adGroups ?? []).map((g) => [g.id, g])) })

/**
 * An ad group as a rule keeps it. The start ticks say what a person expects of it: an exact one gets the new keywords of a
 * harvest and is not looked in; every other one is looked in. A negative rule looks and blocks in the same ad group, exact only.
 */
export function addedGroup(kind: RuleDraft['kind'], g: RuleAdGroup, c: RuleCampaign | undefined): DraftGroup {
  const exact = g.match === 'exact', negative = kind === 'negative-targeting'
  return {
    id: g.id, name: g.name, campaignId: g.campaignId, campaignName: c?.name ?? null, status: g.status, adProduct: c?.program ?? null, portfolioId: c?.portfolioId ?? null,
    look: negative || !exact, types: { P: false, E: negative || exact, product: false }, paused: false,
  }
}

const LOOKS = new Set(['auto', 'broad', 'phrase', 'mixed'])
export interface Suggestion { paths: DraftPath[]; /** Product lines with ads that got a path, and all of them. */ used: number; of: number }
/**
 * "Suggest": one path for each product line, the ones with the most spend first. It looks in the automatic, broad and
 * phrase ad groups of the line and makes the keyword in its exact one (not a brand campaign when there is another; then the one with the most spend), all in
 * one market. A negative rule gets the same ad groups to look in, as one list.
 */
export function suggest(kind: RuleDraft['kind'], p: RuleMakerPlaces, market: string, most = 10): Suggestion {
  const k = known(p), runs = (s: string) => s.toUpperCase() === 'ENABLED', taken = new Set<string>()
  const by = new Map<string, RuleAdGroup[]>()
  for (const g of p.adGroups) by.set(g.campaignId, [...(by.get(g.campaignId) ?? []), g])
  const spent = (id: string) => k.campaigns.get(id)?.spendCents ?? 0
  // A brand campaign is no place for a search that shoppers typed without the brand: another exact one goes first.
  const brand = (id: string) => /\bbrand\b/i.test(k.campaigns.get(id)?.name ?? '') || p.adGroups.some((g) => g.campaignId === id && /\bbrand\b/i.test(g.name))
  const lines = p.products.flatMap((line) => {
    const camps = line.campaignIds.flatMap((id) => { const c = k.campaigns.get(id); return c && c.program === 'SP' && runs(c.status) && (!market || c.market === market) ? [c] : [] })
    const markets = [...new Set(camps.map((c) => c.market))]
    return markets.map((m) => { const here = camps.filter((c) => c.market === m); return { camps: here, spend: here.reduce((n, c) => n + spent(c.id), 0) } })
  }).filter((l) => l.camps.length).sort((a, b) => b.spend - a.spend)
  const paths: DraftPath[] = []
  let of = 0
  for (const line of lines) {
    const groups = line.camps.flatMap((c) => by.get(c.id) ?? []).filter((g) => runs(g.status) && !taken.has(g.id))
    const look = groups.filter((g) => LOOKS.has(g.match)).sort((a, b) => spent(b.campaignId) - spent(a.campaignId))
    const exact = groups.filter((g) => g.match === 'exact').sort((a, b) => Number(brand(a.campaignId)) - Number(brand(b.campaignId)) || spent(b.campaignId) - spent(a.campaignId))[0]
    if (!look.length || (kind === 'keyword-harvesting' && !exact)) continue
    of++
    if (paths.length >= most) continue
    const use = kind === 'keyword-harvesting' ? [...look, exact] : look
    for (const g of use) taken.add(g.id)
    paths.push({ key: newKey(), groups: use.map((g) => addedGroup(kind, g, k.campaigns.get(g.campaignId))) })
  }
  return { paths: kind === 'negative-targeting' ? [{ key: newKey(), groups: paths.flatMap((x) => x.groups) }] : paths, used: paths.length, of }
}

/** A path has no name of its own in a rule: it is called by the product line all its campaigns advertise, else "Path 2". */
export function pathName(path: DraftPath, at: number, p: RuleMakerPlaces | null): string {
  const camps = [...new Set(path.groups.map((g) => g.campaignId))]
  const line = camps.length && p ? p.products.filter((x) => camps.every((c) => x.campaignIds.includes(c))).sort((a, b) => a.campaignIds.length - b.campaignIds.length)[0] : undefined
  return line?.name ?? `Path ${at + 1}`
}

// ── "Stop waste alone": exact blocks only ───────────────────────────────────────────────────────────────────────────

export type TicksBefore = ReadonlyMap<string, DraftGroup['types']>
const key = (path: DraftPath, g: DraftGroup) => `${path.key}:${g.id}`
const exactOnly = (s: Pick<StopWasteForm, 'on' | 'kind'>) => s.on && s.kind === 'NEGATE_TERM'
/** Every ad group it looks in blocks exact words, and none a phrase or a product. The ticks from before are remembered. */
export function toExactOnly(paths: DraftPath[], before: TicksBefore): { paths: DraftPath[]; before: Map<string, DraftGroup['types']> } {
  const was = new Map(before)
  const next = paths.map((p) => ({ ...p, groups: p.groups.map((g) => {
    if (!g.types.P && !g.types.product && (g.types.E || !g.look)) return g
    if (!was.has(key(p, g))) was.set(key(p, g), g.types)
    return { ...g, types: { P: false, E: g.types.E || g.look, product: false } }
  }) }))
  return { paths: next, before: was }
}
/** The ticks as they were before; an ad group that came in since keeps its own. */
export const backToTicks = (paths: DraftPath[], before: TicksBefore): DraftPath[] =>
  (before.size ? paths.map((p) => ({ ...p, groups: p.groups.map((g) => { const t = before.get(key(p, g)); return t ? { ...g, types: t } : g }) })) : paths)
/** The rule with "Stop waste alone" switched or moved to its other choice: the ticks go with it, and come back. */
export function withWaste(d: RuleDraft, next: StopWasteForm, before: TicksBefore): { d: RuleDraft; before: TicksBefore } {
  const was = exactOnly(d.waste), will = exactOnly(next)
  if (!was && will) { const x = toExactOnly(d.paths, before); return { d: { ...d, waste: next, paths: x.paths }, before: x.before } }
  if (was && !will) return { d: { ...d, waste: next, paths: backToTicks(d.paths, before) }, before: new Map() }
  return { d: { ...d, waste: next }, before }
}
/** Are the phrase and product ticks closed now? Not for a stored rule that has some: it keeps them until a person clears them. */
export const exactHeld = (d: RuleDraft): boolean => d.kind === 'negative-targeting' && exactOnly(d.waste) && !d.paths.some((p) => p.groups.some((g) => g.types.P || g.types.product))
