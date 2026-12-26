/** The questions of this page as lines of the shared table, and how a yes, a no and a stop are sent. One line is one question: it can hold several changes. Pure but for the calls. */
import type { AskCalls, Answered } from '../_rules/AskTable'
import type { AskLine } from '../_rules/asks'
import { decideAsks } from '../_rules/ruleApi'
import { answered } from '../_searches/requests'
import { serverWords } from '../../_shared/serverWords'
import { aMonth, askedSaid, cash, curOf, expectOf, expectSaid, isBrainAsk, isCard, isOwn, nameOf, onlyRead, plural, reachesSaid, type Row } from './waste/rows'
import { MOST, stopOne, decide } from './waste/wasteApi'

/** One line for each question that waits. A rule by its number, "brain" the Brain, "you" a person or Claude. */
export const askerId = (r: Row): string => (!r.w.waiting ? 'you' : isBrainAsk(r.w) ? 'brain' : isCard(r.w) ? r.w.waiting.by.id : 'you')
/** What a yes does, in few words: the question's own change, which can be another one than the row would get. */
export function doesSaid(r: Row): string {
  const a = r.w.waiting!, act = a.action ?? r.w.verb.action
  if (act === 'REMOVE_NEGATIVE') return a.atAmazon === false ? 'Out of Nexus' : 'Open again'
  if (act === 'PAUSE') return a.keepPaused === false ? 'Paused' : 'Paused, stays paused'
  return `Blocked, ${act === 'NEGATE_PHRASE' ? 'phrase' : act === 'NEGATE_ASIN' ? 'product' : 'exact'}${a.level === 'CAMPAIGN' || (a.level === undefined && r.w.verb.where === 'campaign') ? ', whole campaign' : ''}`
}
export function askLines(rows: readonly Row[], held: string | null): AskLine[] {
  const by = new Map<string, Row[]>()
  for (const r of rows) if (r.w.waiting) by.set(r.w.waiting.approvalId, [...(by.get(r.w.waiting.approvalId) ?? []), r])
  return [...by].map(([id, mine]): AskLine => {
    const first = mine[0]!, { w } = first, a = w.waiting!, words = a.text?.trim(), other = !!words && words.toLowerCase() !== w.text.toLowerCase(), spent = w.d?.spendCents, less = typeof spent === 'number' && a.action !== 'REMOVE_NEGATIVE' ? aMonth(spent, w.test.windowDays) : null, all = a.changes ?? a.plan?.steps ?? 1, more = mine.length > 1 ? ` and ${plural(mine.length - 1, 'more place')}` : ''
    const lines = mine.length > 1 ? mine.map((r) => `${nameOf(r.w)}: ${doesSaid(r)}, in ${r.w.campaign.name}, ${r.w.adGroup.name}`) : [], off = a.plan?.offPage ?? 0
    return {
      id, target: first.id, group: askerId(first), ebay: false, name: other ? words! : nameOf(w), match: null,
      campaign: { name: `${w.campaign.name}${more}`, href: w.campaign.href ?? null }, adGroup: null,
      why: w.askOnly ? 'Look at it before you say yes' : `${plural(w.d?.clicks ?? 0, 'click')}, ${expectSaid(expectOf(w))}${expectOf(w).sales === null || expectOf(w).orders ? '' : ' sales'}`, age: askedSaid(w), now: w.askOnly ? '–' : cash(w, spent), next: doesSaid(first), nowCents: null, nextCents: null, currency: curOf(w),
      own: false, brain: false, shown: { stamp: a.stamp ?? null }, held: first.block ? onlyRead(w) : held, effect: less ? `About ${cash(w, less, true)} less a month` : isOwn(w) ? 'The keyword stops' : '',
      also: all > 1 || lines.length ? { tag: reachesSaid(w) ?? `One yes: ${plural(all, 'change')}`, lines: [...lines, ...(off ? [`${plural(off, 'more change')} of this question ${off === 1 ? 'stands' : 'stand'} on another page: open the row to read ${off === 1 ? 'it' : 'them'}`] : [])] } : undefined,
    }
  })
}

export const negativeAsks: AskCalls = {
  noun: 'Search', no: 'A no changes nothing at the shop.',
  decide: async (lines, yes) => {
    const out: Record<string, Answered> = {}
    for (let i = 0; i < lines.length; i += MOST) {
      const part = lines.slice(i, i + MOST), sent = await decide(part.map((l) => ({ approvalId: l.id, decide: yes ? 'approve' as const : 'reject' as const, ...(yes && l.shown?.stamp ? { shown: { stamp: l.shown.stamp } } : {}) })))
      for (const l of part) { const a = sent.ok ? sent.data.results.find((x) => x.approvalId === l.id) : null, r = a ? answered(a, yes) : null; out[l.id] = r ? { ...r.said, words: r.said.ok ? r.said.words : serverWords(r.said.words), ...(r.known ? { known: true as const } : {}), ...(r.queued.length ? { queue: r.queued } : {}) } : { ok: false, words: sent.ok ? 'No answer for this one' : serverWords(sent.words) } }
    }
    return out
  },
  // A yes goes back under "Stopped" once it stands at Amazon; a closed no comes back only when a rule asked it.
  canGoBack: async (lines, yes) => !yes && lines.every((l) => l.id.startsWith('suggestion:')),
  back: async (lines) => { const sent = await decideAsks(lines.map((l) => ({ id: l.id.replace(/^suggestion:/, ''), kind: 'restore' as const }))); return Object.fromEntries(lines.map((l) => { const a = sent.ok ? sent.results.find((x) => x.id === l.id.replace(/^suggestion:/, '')) : null; return [l.id, a?.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: sent.ok ? a?.error ?? 'Not taken back' : sent.words }] })) },
  stop: stopOne,
}
