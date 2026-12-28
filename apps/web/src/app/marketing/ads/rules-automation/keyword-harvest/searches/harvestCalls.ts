/**
 * What the page sends about its searches, as one answer for each row: harvest, yes, no, take back, skip. Every write is one
 * request that Nexus approves and carries out some seconds later (`_shared/harvestApi.ts`), so it can be stopped until then; the
 * block where a search was found is written only after its keyword stands at Amazon. Nothing here throws.
 */
import { byPress } from '../../../_parts/press'
import { decideAsks } from '../../_rules/ruleApi'
import { answered, requested, stopWith } from '../../_searches/requests'
import type { Answer as Said, RowSaid } from '../../_searches/useActs'
import { applyHarvest, decideWaiting, previewHarvest, skipTerms, undoHarvests, unskipTerms, type Sent } from '../_shared/harvestApi'
import { shownStamp, type HarvestCandidateRow, type HarvestTo, type PreviewAnswer, type PreviewBody, type RequestAnswer, type SkipAnswer, type SkipDays } from '../_shared/types'
import { takeBack } from '../harvest-to/harvestToApi'
import { isPart, questions, shownRow, skipAgain, type Row } from './searchModel'

export type { RowSaid, Stop } from '../../_searches/useActs'
/** `changed`: they moved since the page was read, so nothing was sent: the rows as they are now. */
export interface Answer extends Said { changed?: HarvestCandidateRow[] }
const NO_ANSWER = 'No answer for this one'
/** One request holds every search of a press: when one of them moved, none goes. */
const WITH_IT = 'Not sent: another search of this press changed. Press again'
/** The routes take this many at once. */
const MAX = { decide: 200, undo: 200, skip: 5000 }
const parts = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
const all = (rows: readonly { id: string }[], said: RowSaid): Record<string, RowSaid> => Object.fromEntries(rows.map((r) => [r.id, said]))

/** How a thing is stopped, by the word before its id (`_searches/requests.ts`). */
export const stopOne = stopWith((id) => takeBack(id, 'scheduled'))
export const ofRequest = (rows: readonly { id: string }[], out: Sent<RequestAnswer>): Answer => {
  if (!out.ok) {
    const moved = new Set(out.changed?.map((c) => c.id))
    return { rows: Object.fromEntries(rows.map((r) => [r.id, { ok: false, words: moved.size && !moved.has(r.id) ? WITH_IT : out.words }])), queued: [], codes: [], ...(out.changed ? { changed: out.changed } : {}) }
  }
  const r = requested('own', out.data.changeSetId, out.data.status === 'queued' ? { ok: false, ...out.data.approve } : { ok: true, executeAfter: out.data.executeAfter })
  return { rows: all(rows, r.said), queued: r.queued.map((q) => ({ ...q, rows: rows.map((x) => x.id) })), codes: r.code ? [out.data.changeSetId] : [] }
}

/** Something a person has to see before it goes: a new campaign and its budget, a limit of their own that it passes. */
export const mustLook = (p: Pick<PreviewAnswer, 'totals' | 'pastOwnLimits'>): boolean => p.totals.campaigns > 0 || p.totals.portfolios > 0 || !!p.pastOwnLimits?.length

/** "Finish it" sends the blocks that are missing. Somebody paused or removed its keyword since: then it would start one, with a bid that its row does not show. */
const bidsAgain = (rows: readonly Row[], p: Pick<PreviewAnswer, 'steps'>): boolean => p.steps.some((s) => (s.kind === 'keyword' || s.kind === 'enable') && rows.some((r) => r.id === s.candidateId && isPart(r.c)))

export const plainBody = (rows: readonly Row[], to?: HarvestTo): PreviewBody => ({ items: rows.map((r) => ({ candidateId: r.id, match: 'EXACT' as const, ...(to ? { to } : {}) })) })
/** One press: each search to the place Nexus says. `look`: it cannot go without a look first. */
export async function harvestNow(rows: readonly Row[]): Promise<Answer | 'look'> {
  const body = plainBody(rows), plan = await previewHarvest(body)
  if (!plan.ok) return { rows: all(rows, { ok: false, words: plan.words }), queued: [], codes: [] }
  if (mustLook(plan.data) || bidsAgain(rows, plan.data)) return 'look'
  const no = new Map(plan.data.blocked.map((b) => [b.candidateId, b.reason])), go = rows.filter((r) => !no.has(r.id)), left = Object.fromEntries([...no].map(([id, words]) => [id, { ok: false, words }]))
  if (!plan.data.totals.ok || !go.length) return { rows: { ...all(rows, { ok: false, words: 'Nothing can go now' }), ...left }, queued: [], codes: [] }
  // Each search goes with what its row says, so what nobody saw is never sent.
  const shown = new Map(rows.map((r) => [r.id, shownRow(r.c)])), items = body.items.map((i) => ({ ...i, shown: shown.get(i.candidateId) }))
  const sent = ofRequest(go, await applyHarvest({ ...body, items, planHash: plan.data.planHash, approve: true, why: 'Harvested on the page Keyword harvest' }))
  return { ...sent, rows: { ...sent.rows, ...left } }
}

/** Yes or no to the questions these rows belong to, one answer for each question; every row of a question gets its answer. */
export async function decideRows(rows: readonly Row[], yes: boolean): Promise<Answer> {
  const out: Answer = { rows: {}, queued: [], codes: [] }
  for (const part of parts(questions(rows), MAX.decide)) {
    const sent = await decideWaiting(part.map((approvalId) => ({ approvalId, decide: yes ? 'approve' as const : 'reject' as const, ...(yes ? shownStamp(rows.find((r) => r.c.waiting?.approvalId === approvalId)?.c.waiting) : {}) })))
    for (const id of part) {
      const mine = rows.filter((r) => r.c.waiting?.approvalId === id), a = sent.ok ? sent.data.results.find((x) => x.approvalId === id) : null
      if (!sent.ok || !a) { Object.assign(out.rows, all(mine, { ok: false, words: sent.ok ? NO_ANSWER : sent.words })); continue }
      const r = answered(a, yes)
      Object.assign(out.rows, all(mine, r.said)); out.queued.push(...r.queued.map((q) => ({ ...q, rows: mine.map((x) => x.id) }))); if (r.code) out.codes.push(id); if (r.known) out.known = true
    }
  }
  // One press is one "Stop": it stands once, with all its rows.
  out.queued = byPress(out.queued, (x, y) => ({ ...x, rows: [...new Set([...x.rows, ...y.rows])] }))
  return out
}
export { answered }
/** A no that is taken back: only a rule's question can wait again, a closed request cannot. */
export async function askAgain(rows: readonly Row[]): Promise<Record<string, RowSaid>> {
  const mine = rows.filter((r) => r.c.waiting?.kind === 'rule-ask'), out = await decideAsks(mine.map((r) => ({ id: r.c.waiting!.approvalId, kind: 'restore' as const })))
  return Object.fromEntries(rows.map((r) => {
    const a = out.ok ? out.results.find((x) => x.id === r.c.waiting?.approvalId) : null
    return [r.id, !mine.includes(r) ? { ok: false, words: 'This question is closed: it comes back when Nexus asks again' } : a?.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: out.ok ? a?.error ?? NO_ANSWER : out.words }]
  }))
}
/** Take harvests back: each block that was added goes, then each keyword is paused, never deleted. */
export async function undoRows(rows: readonly Row[]): Promise<Answer> {
  const out: Answer = { rows: {}, queued: [], codes: [] }
  for (const part of parts(rows, MAX.undo)) {
    const a = ofRequest(part, await undoHarvests({ harvestIds: part.map((r) => r.c.lastHarvest!.harvestId), approve: true, why: 'Taken back on the page Keyword harvest' }))
    Object.assign(out.rows, a.rows); out.queued.push(...a.queued); out.codes.push(...a.codes)
  }
  return out
}

const skipped = (rows: readonly { id: string }[], out: Sent<SkipAnswer>, words: string): Record<string, RowSaid> => {
  if (!out.ok) return all(rows, { ok: false, words: out.words })
  const no = new Map(out.data.refused.map((r) => [r.id, r.why]))
  return Object.fromEntries(rows.map((r) => [r.id, no.has(r.id) ? { ok: false, words: no.get(r.id)! } : { ok: true, words }]))
}
export async function skipRows(rows: readonly Row[], days: SkipDays): Promise<Record<string, RowSaid>> {
  const out: Record<string, RowSaid> = {}
  for (const part of parts(rows, MAX.skip)) Object.assign(out, skipped(part, await skipTerms(part.map((r) => r.id), days), 'Skipped'))
  return out
}
export async function unskipRows(rows: readonly Row[]): Promise<Record<string, RowSaid>> {
  const out: Record<string, RowSaid> = {}
  for (const part of parts(rows, MAX.skip)) Object.assign(out, skipped(part, await unskipTerms(part.map((r) => r.id)), 'Back in the list'))
  return out
}
/** "Bring back" taken back: each one is skipped again, about as long as it was. */
export async function skipAsBefore(rows: readonly Row[]): Promise<Record<string, RowSaid>> {
  const out: Record<string, RowSaid> = {}
  for (const days of [7, 30, null] as const) { const mine = rows.filter((r) => skipAgain(r.c.skipped?.until) === days); if (mine.length) Object.assign(out, await skipRows(mine, days)) }
  return out
}
