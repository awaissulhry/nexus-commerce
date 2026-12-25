/**
 * The rules that stop waste, as lines of the shared list (`_rules/`): the server's row, with what its stops saved. Two more
 * stand above them and are changed on their own pages: the Brain, and Harvest, which blocks a search where it found it. Pure.
 */
import { MODE_WORD, reasonSaid, holdsOf, plural, type BidRuleRow } from '../../bid/rules/bidRulesModel'
import { cash } from '../../_searches/words'
import { said } from '../waste/history'
import { savedParts, type StoppedItem } from '../waste/stopped'
import type { WasteRuleRow } from './ruleTypes'

export const HARVEST_ID = 'harvest'
/** What its stops cost before and cost now, as a month; null when none is old enough to say. */
export interface RuleSaved { from: number; to: number; stops: number; early: number; currency: string; market: string }
export interface NegRow extends BidRuleRow { neg: WasteRuleRow; saved: RuleSaved | null }
export const isNeg = (r: BidRuleRow): r is NegRow => 'neg' in r

/** Who a stop belongs to: a rule by its number, the Brain, or Harvest. */
export const stopsBy = (id: string, halted: readonly StoppedItem[]): StoppedItem[] => halted.filter(({ s }) => (id === 'brain' ? s.owner.kind === 'BRAIN' : id === HARVEST_ID ? s.owner.kind === 'HARVEST' : s.owner.kind === 'RULE' && s.owner.id === id))
export function savedBy(id: string, halted: readonly StoppedItem[] | null): RuleSaved | null {
  const mine = halted ? stopsBy(id, halted) : [], first = mine[0]?.s
  // Two currencies are never added: a rule works in one market, and one for all markets says it in its window.
  if (!first || mine.some(({ s }) => s.currency !== first.currency)) return null
  const known = mine.flatMap(({ s }) => savedParts(s) ?? []).filter((x) => x.days > 0)
  return known.length ? { from: Math.round(known.reduce((n, x) => n + x.perDay * 30, 0)), to: Math.round(known.reduce((n, x) => n + (x.after / x.days) * 30, 0)), stops: known.length, early: mine.length - known.length, currency: first.currency, market: first.market } : null
}
export function rowOfRule(w: WasteRuleRow, halted: readonly StoppedItem[] | null): NegRow {
  const top = w.source !== 'rule', { adGroup, ...scope } = w.scope
  return {
    id: w.id, kind: top ? 'brain' : 'rule', name: w.source === 'harvest' ? 'Harvest' : w.name, sentence: w.sentence, market: w.market, mode: w.mode, waiting: w.waiting, archived: w.archived, lastRunAt: w.lastRunAt, nextRunAt: w.nextRunAt, firstRunAt: w.firstRunAt, thenRunAt: w.thenRunAt, schedule: w.schedule, effect: null,
    scope: adGroup && !scope.adGroups.length ? { ...scope, adGroups: [adGroup] } : scope,
    changed7d: { portfolios: w.changed7d.portfolios, campaigns: w.changed7d.campaigns, adGroups: w.changed7d.adGroups, counts: w.changed7d.counts, bids: 0, keywords: stopped7(w) },
    last7d: { ...w.last7d, brainInputs: 0 }, neg: w, saved: savedBy(w.id, halted),
  }
}
/** How many it stopped in 7 days. */
export const stopped7 = (w: WasteRuleRow): number => w.changed7d.paused + w.changed7d.negated
export const stopped7Said = (w: WasteRuleRow): string => [w.changed7d.negated ? plural(w.changed7d.negated, 'block') : '', w.changed7d.paused ? `${plural(w.changed7d.paused, 'keyword')} paused` : ''].filter(Boolean).join(', ')

/** What a rule does, in the words of a person: "No sale, 20 clicks, 1.5 × what one sale may cost, 60 days: block it". */
export function lineSaid(w: Pick<WasteRuleRow, 'sentence' | 'test' | 'kind'>): string {
  const t = w.test
  if (t) return `No sale on ${t.minClicks} clicks and ${t.cpaMultiple === 1 ? '1' : t.cpaMultiple} × what one sale may cost, ${t.windowDays} days: ${t.kind === 'PAUSE_KEYWORD' ? 'pause it and keep it paused' : 'block it'}`
  return said(w.sentence.replace(/ · /g, ', ')).replace(/^./, (x) => x.toUpperCase()).replace(/\bPPC Orders\b/gi, 'orders from ads').replace(/\bACOS\b/g, 'ACoS').replace(/ = (€|£)?0\b/g, ' none').replace(/≥/g, 'at least').replace(/≤/g, 'at most').replace(/ > /g, ' over ').replace(/ < /g, ' under ').replace(/\b(\d+) d\b/g, '$1 days')
}
export const savedSaid = (s: RuleSaved): { from: string; to: string } => ({ from: cash(s, s.from, true), to: cash(s, s.to, true) })
/** One small line under the mode: what holds it, in plain words. */
export function noteSaid(r: BidRuleRow): { text: string; why: string; less: boolean } | null {
  const holds = holdsOf(r.mode), why = holds.map((h) => said(reasonSaid(h))).join('. ')
  if (r.mode.acts !== r.mode.set) return { text: r.mode.acts === 'OFF' ? 'Now it does nothing' : r.mode.set === 'WATCH' ? 'It asks you too' : `Now only ${MODE_WORD[r.mode.acts]}`, why: why || 'Something holds it lower now', less: true }
  return holds[0] ? { text: said(holds[0].label), why, less: false } : null
}
