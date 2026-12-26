/**
 * What the window of one helper saves in one look: where it may act, its limits, its place in the order, and its step. Everything that lets
 * it do more waits for the rest (`lines.ts`): on Auto it never works in more places, or with fewer limits, than the person saw in the look.
 */
import type { AdsRoomDial, AdsRoomHelper, AdsRoomOne, AdsRoomStep } from '@nexus/shared/ads-room'
import { roomRank } from '@nexus/shared/ads-room'
import { marketName } from '../../../_frame'
import { plural } from '../../../_today/values'
import { money } from '../../../campaigns/_manager/format'
import { call } from '../../dayparting/_data/api'
import { savePriority, saveScope } from '../../_rules/ruleApi'
import { scopeOf, type WhereDraft } from '../../_rules/where'
import type { ScopeOptionsAnswer } from '../../_shared/scopeFilter/scopeFilterModel'
import { inOrder, wayOfPlace, type LookLine, type Said, type WayLine } from './lines'
import { changeOf, NOT_TAKEN, told } from './model'
import { saidOf, saveStep } from './saves'

/** The limits a person may set on a rule, in words. */
export const LIMIT: Readonly<Record<string, { name: string; field?: string; none: string }>> = {
  changes_day: { name: 'Changes a day, at most', field: 'maxWritesPerDay', none: 'No limit' }, looks_day: { name: 'Looks that may change something, a day', field: 'maxExecutionsPerDay', none: 'No limit' },
  one_change: { name: 'One change, at most', field: 'maxValueCentsEur', none: 'No limit' }, spend_day: { name: 'Stops when the ads cost, a day', field: 'maxDailyAdSpendCentsEur', none: 'No limit' },
  changes_look: { name: 'Changes in one look, at most', none: 'No limit' }, step_most: { name: 'One step, at most', none: 'No limit' }, least_clicks: { name: 'Only with clicks, at least', none: 'Any' }, least_spend: { name: 'Only with ads cost, at least', none: 'Any' }, rest_hours: { name: 'Hours between two changes of one ad', none: 'None' },
}
/** What a person typed for a limit: a number in its unit, null for no limit, undefined when it is no number. Pure. */
export function limitTyped(text: string, unit: string): number | null | undefined {
  const t = text.trim().replace(/^€\s*/, '').replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return !/^\d+(\.\d+)?$/.test(t) || !Number.isFinite(n) ? undefined : unit === 'money' ? Math.round(n * 100) : Number.isInteger(n) ? n : undefined
}
export const saidLimit = (value: number | string | null, unit: string, none: string): string => (value === null ? none : unit === 'money' ? money(Number(value), 'EUR') : unit === 'percent' ? `${value}%` : String(value))
/** "Italy, one portfolio: Shoes". */
export function whereSaid(d: WhereDraft, o: ScopeOptionsAnswer): string {
  const line = o.productLines.find((l) => l.id === d.line)
  return [d.market ? marketName(d.market) : 'All markets', d.camps === 'port' ? o.portfolios.find((p) => p.externalPortfolioId === d.port)?.name ?? d.port : d.camps === 'camp' ? o.campaigns.find((c) => c.id === d.camp)?.name ?? d.camp : 'all campaigns', d.prod === 'all' ? null : d.prod === 'size' ? line?.children?.find((c) => c.id === d.size)?.name ?? d.size : line?.name ?? d.line].filter(Boolean).join(', ')
}

export interface HelperDraft {
  h: AdsRoomHelper; name: string; dial: AdsRoomDial | null; step: AdsRoomStep
  /** Its place in the order; null: as it is. */
  order: number | null
  /** The place of now and the new one; null: as it is. */
  place: { was: WhereDraft; next: WhereDraft; options: ScopeOptionsAnswer; hit: number | null } | null
  limits: ReadonlyArray<{ now: AdsRoomOne['limits'][number]; next: number | null }>
}
export function helperLines({ h, name, dial, step, order, place, limits }: HelperDraft): LookLine[] {
  const id = h.id.slice(h.id.indexOf(':') + 1), words = (t: string) => told(t, NOT_TAKEN)
  const patch = async (body: Record<string, unknown>): Promise<Said> => { const a = await call('PATCH', `automation-rules/${encodeURIComponent(id)}`, body); return a.ok ? null : a.status === 0 || a.status >= 500 ? { words: words(a.error), lost: true } : words(a.error) }
  const put = async (d: WhereDraft): Promise<Said> => saidOf(await saveScope(id, scopeOf(d)), words), rank = async (n: number): Promise<Said> => saidOf(await savePriority(id, n), words), out: WayLine[] = []
  if (place) { const { was, next, options, hit } = place, way = wayOfPlace(was, next); out.push({ way, change: { id: 'where', where: name, what: 'Where it may act', now: whereSaid(was, options), next: whereSaid(next, options), ...(hit === null ? {} : { note: `It reaches ${plural(hit, 'campaign')}` }), ...(way === 'more' || way === 'both' ? { raise: true } : {}) }, save: () => put(next), back: () => put(was) }) }
  for (const { now, next } of limits) { const w = LIMIT[now.key]!, more = now.value !== null && (next === null || next > Number(now.value)); out.push({ way: more ? 'more' : 'less', change: { id: now.key, where: name, what: w.name, now: saidLimit(now.value, now.unit, w.none), next: saidLimit(next, now.unit, w.none), ...(more ? { raise: true } : {}) }, save: () => patch({ [w.field!]: next }), back: () => patch({ [w.field!]: now.value }) }) }
  if (order !== null && order !== h.order) out.push({ way: 'same', change: { id: 'order', where: name, what: 'Its place in the order', now: String(h.order ?? 100), next: String(order), note: 'The lower number goes first' }, save: () => rank(order), back: () => rank(h.order ?? 100) })
  if (step !== h.step) out.push({ way: roomRank(step) > roomRank(h.step) ? 'more' : 'less', step: true, change: { ...changeOf(h, step, dial), id: 'step' }, save: () => saveStep(h, h.step, step), back: () => saveStep(h, step, h.step, true) })
  return inOrder(out)
}
