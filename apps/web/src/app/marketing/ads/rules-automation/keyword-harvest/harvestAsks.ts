/** The questions of this page as lines of the shared table, and how a yes, a no and a stop are sent. One line is one question: it can hold several searches with all their blocks. Pure but for the calls. */
import type { AskCalls, Answered } from '../_rules/AskTable'
import type { AskLine } from '../_rules/asks'
import { decideAsks } from '../_rules/ruleApi'
import { answered, stopOne } from './searches/harvestCalls'
import { askedSaid, cash, curOf, goesTo, isPage, matchWord, nameOf, pct, plural, searches, stateOf, type Row } from './searches/searchModel'
import { decideWaiting } from './_shared/harvestApi'

/** Every change of a question, in words: the new campaign first, then each keyword and its blocks. */
export function changesOf(rows: readonly Row[]): string[] {
  const camps = new Set<string>()
  return rows.flatMap(({ c }) => {
    const to = goesTo(c), out: string[] = []
    if (to?.isNew && !camps.has(to.campaign)) { camps.add(to.campaign); out.push(`New campaign ${to.campaign}, ${cash(c, to.budgetCents)} a day, bidding down only`) }
    out.push(`New ${matchWord(c).toLowerCase()} ${isPage(c) ? '' : 'keyword '}“${nameOf(c)}”, ${cash(c, c.startBidCents)}${to ? `, in ${to.campaign}, ${to.group}` : ''}`)
    for (const s of c.sources) if (s.action === 'negate') out.push(`Block “${nameOf(c)}”, exact, in ${s.campaign.name}, ${s.adGroup.name}`)
    for (const f of c.funnel) out.push(`Block “${nameOf(c)}”, ${f.match === 'PHRASE' ? 'phrase' : 'exact'}, in ${f.campaign.name}, ${f.adGroup.name}`)
    return out
  })
}
/** One line for each question that waits. `ruleId` names its rule, "brain" the Brain, "you" a person or Claude. */
export const askerId = (r: Row): string => (r.c.waiting?.by.kind === 'RULE' ? r.c.waiting.by.id ?? 'you' : r.c.waiting?.by.kind === 'BRAIN' ? 'brain' : 'you')
export function askLines(rows: readonly Row[], held: string | null, now = Date.now()): AskLine[] {
  const by = new Map<string, Row[]>()
  for (const r of rows) if (r.c.waiting && r.group !== 'harvested') by.set(r.c.waiting.approvalId, [...(by.get(r.c.waiting.approvalId) ?? []), r])
  return [...by].map(([id, mine]) => {
    const first = mine[0]!, c = first.c, to = goesTo(c), changes = changesOf(mine), stale = mine.find((r) => r.group === 'stale'), blocks = mine.reduce((n, r) => n + r.c.sources.filter((s) => s.action === 'negate').length + r.c.funnel.length, 0), camps = changes.filter((x) => x.startsWith('New campaign')).length
    return {
      id, target: first.id, group: askerId(first), ebay: false, name: mine.length > 1 ? `${nameOf(c)} and ${mine.length - 1} more` : nameOf(c), match: null,
      to: 'To', campaign: to ? { name: to.campaign, href: to.campaignHref } : null, adGroup: null,
      why: `${plural(c.metrics.orders, 'order')}, ACoS ${pct(c.metrics.acosPct)}`, age: askedSaid(c, now), now: 'No bid', next: cash(c, c.startBidCents), nowCents: null, nextCents: c.startBidCents ?? null, currency: curOf(c),
      own: false, brain: false, held: stale ? stateOf(stale, now).why : first.block ?? held, effect: `${matchWord(c)}, ${plural(blocks, 'block')}`,
      also: changes.length > 1 ? { tag: `One yes: ${mine.length > 1 ? `${searches(mine.length)}, ` : ''}${changes.length} changes${camps ? `, ${camps === 1 ? '1 is a new campaign' : `${camps} are new campaigns`}` : ''}`, lines: changes } : undefined,
    }
  })
}

export const harvestAsks: AskCalls = {
  noun: 'Search', no: 'A no changes nothing at the shop.',
  decide: async (lines, yes) => {
    const out: Record<string, Answered> = {}
    for (let i = 0; i < lines.length; i += 200) {
      const part = lines.slice(i, i + 200), sent = await decideWaiting(part.map((l) => ({ approvalId: l.id, decide: yes ? 'approve' as const : 'reject' as const })))
      for (const l of part) { const a = sent.ok ? sent.data.results.find((x) => x.approvalId === l.id) : null; const r = a ? answered(a, yes) : null; out[l.id] = r ? { ...r.said, ...(r.queued.length ? { queue: r.queued } : {}) } : { ok: false, words: sent.ok ? 'No answer for this one' : sent.words } }
    }
    return out
  },
  // A yes goes back under "Harvested" once it stands at Amazon; a closed no comes back only when a rule asked it.
  canGoBack: async (lines, yes) => !yes && lines.every((l) => l.group !== 'you' && l.group !== 'brain'),
  back: async (lines) => { const sent = await decideAsks(lines.map((l) => ({ id: l.id, kind: 'restore' as const }))); return Object.fromEntries(lines.map((l) => { const a = sent.ok ? sent.results.find((x) => x.id === l.id) : null; return [l.id, a?.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: sent.ok ? a?.error ?? 'Not taken back' : sent.words }] })) },
  stop: stopOne,
}
