/**
 * What the page Negative targeting sends, as one answer for each row: stop, take back, yes, no, skip. A change is looked at
 * first (what it does, what it may not do), then sent as one request that Nexus approves for the person and carries out some
 * seconds later, so one "Stop" takes all of it back until then. Nothing here throws.
 */
import { byPress } from '../../../_parts/press'
import { plainWords, serverWords } from '../../../_shared/serverWords'
import { decideAsks } from '../../_rules/ruleApi'
import { answered, requested, type Sent } from '../../_searches/requests'
import type { Answer, RowSaid } from '../../_searches/useActs'
import { holdFrom, KEPT_SAFE, questions, type Row } from './rows'
import { applyItems, decide, MOST, previewItems, reopenSkips, skip, undoChange, undoSet, unskip, type SkipSpan } from './wasteApi'
import type { ApplyAnswer, HistoryItem, PreviewAnswer, PreviewStep, WasteItem } from './wasteTypes'

const NO_ANSWER = 'No answer for this one'
const all = (ids: readonly string[], said: RowSaid): Record<string, RowSaid> => Object.fromEntries(ids.map((id) => [id, said]))
const none = (rows: Record<string, RowSaid>): Answer => ({ rows, queued: [], codes: [] })
const parts = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** The server's reasons to leave a line out, in the words of the page. The rest goes through the one table of all pages. */
const SAYS: Readonly<Record<string, string>> = {
  not_found: 'It is gone since you opened the page', place_not_found: 'Its ad group is gone', wrong_verb: 'This cannot be done with this row', is_negative: 'It is a block already', not_paused: 'It is not paused', not_kept_paused: 'Rules may switch it on already',
  not_a_negative: 'It is not a block any more', keyword_is_paused_not_negated: 'It is your own keyword: pause it, do not block it', asin_campaign_level: 'A product page is blocked in its ad group only', duplicate_row: 'It stands in this list twice', own_place: 'Your own keyword stands in that ad group: a block there would stop it',
  other_product: 'That ad group advertises another product: decide it there', not_running_there: 'It did not run there in the last 90 days, so there is nothing to block', hold_unread: 'Nexus could not read if it may stop this. Try again', stop_left_out: 'Nothing would be stopped, so the protection stays', needs_unprotect: 'The protection stays, so it cannot be stopped', not_an_asin: 'It is not a product page', asin_term: 'It is a product page: block it as a page',
}
export function refusedSaid(no: NonNullable<PreviewStep['refusal']>): string {
  const known = SAYS[no.code]
  if (known) return known
  const held = holdFrom(no.label)
  if (held) return held.why
  if (/already|stands? there|exists/i.test(no.label) && /negative|block/i.test(no.label)) return 'A block stands there already'
  return plainWords(no.label).replace(/\bnegative (exact|phrase|product)\b/gi, 'block').replace(/\bnegatives?\b/gi, (w) => (w.endsWith('s') ? 'blocks' : 'block')).replace(/\bnegated\b/gi, 'blocked').replace(/\bprotected term\b/gi, 'protected word').replace(/\bsearch terms?\b/gi, (w) => (w.endsWith('s') ? 'searches' : 'search')).replace(/\.\s*$/, '')
}

/** One row and what is sent for it. */
export interface Sending { id: string; items: WasteItem[] }
export interface Look { list: Sending[]; items: WasteItem[]; plan: PreviewAnswer }
const itemsOf = (list: readonly Sending[]): WasteItem[] => list.flatMap((x) => x.items)
/** The steps of one row. A block that is taken away stands under its own id. */
export const stepsOf = (look: Pick<Look, 'plan'>, x: Sending): PreviewStep[] => { const mine = new Set(x.items.map((i) => i.rowId)); return look.plan.steps.filter((s) => mine.has(s.rowId)) }
export async function lookAt(list: readonly Sending[]): Promise<Sent<Look>> {
  const items = itemsOf(list)
  if (items.length > MOST) return { ok: false, status: 400, words: `At most ${MOST} in one go` }
  const out = await previewItems(items)
  return out.ok ? { ok: true, data: { list: [...list], items, plan: out.data } } : { ...out, words: serverWords(out.words) }
}
/** Something a person sees before it goes: it would also stop a search that sold. */
export const mustLook = (steps: readonly PreviewStep[]): boolean => steps.some((s) => !s.refusal && (s.reach?.orders ?? 0) > 0)

/** What became of each row, from the answer of a request. */
export function ofRequest(look: Look, out: Sent<ApplyAnswer>): Answer {
  const ids = look.list.map((x) => x.id)
  if (!out.ok) return none(all(ids, { ok: false, words: out.status === 409 ? 'Something changed since you looked. Try again' : serverWords(out.words) }))
  const a = out.data, id = a.changeSetId ?? '', now = a.status === 'applied', r = now ? { said: { ok: true, words: 'Saved' }, queued: [], code: false } : requested('own', id, a.status === 'queued' ? { ok: true, executeAfter: a.executeAfter } : { ok: false, ...a.approve })
  const said = Object.fromEntries(look.list.map((x) => { const steps = stepsOf({ plan: { ...look.plan, steps: a.steps ?? look.plan.steps } }, x), go = steps.filter((s) => !s.refusal), no = steps.find((s) => s.refusal)?.refusal; return [x.id, go.length ? r.said : { ok: false, words: no ? refusedSaid(no) : NO_ANSWER }] })), went = Object.keys(said).filter((k) => said[k]!.ok)
  // With blocks that wait until a protection is gone, one stop takes both steps back.
  return { rows: said, queued: r.queued.map((q) => ({ ...q, queueId: a.followUp ? `follow:${id}` : q.queueId, rows: went })), codes: r.code ? [id] : [] }
}
export async function sendLook(look: Look, code?: string): Promise<{ out: Sent<ApplyAnswer>; answer: Answer }> {
  const out = await applyItems(look.plan.planHash, look.items, code)
  return { out, answer: ofRequest(look, out) }
}
/** One press without a window. `look`: a person has to see it first. */
export async function sendNow(list: readonly Sending[], always = false): Promise<Answer | 'look'> {
  // Something may move between the look and the press: then it is looked at once more.
  for (let again = false; ; again = true) {
    const look = await lookAt(list)
    if (!look.ok) return none(all(list.map((x) => x.id), { ok: false, words: look.words }))
    if (!always && mustLook(look.data.plan.steps)) return 'look'
    if (look.data.plan.steps.every((s) => s.refusal)) return none(Object.fromEntries(list.map((x) => { const no = stepsOf(look.data, x)[0]?.refusal; return [x.id, { ok: false, words: no ? refusedSaid(no) : NO_ANSWER }] })))
    const { out, answer } = await sendLook(look.data)
    if (again || out.ok || out.status !== 409) return answer
  }
}

/** Yes or no to the questions of these rows; the yeses of one press stop together. */
export async function decideRows(rows: readonly Row[], yes: boolean): Promise<Answer> {
  const out: Answer = { rows: {}, queued: [], codes: [] }, stampOf = new Map(rows.flatMap((r) => (r.w.waiting?.stamp ? [[r.w.waiting.approvalId, r.w.waiting.stamp] as const] : []))), by = new Map(questions(rows).map((id) => [id, rows.filter((r) => r.w.waiting?.approvalId === id).map((r) => r.id)]))
  for (const ids of parts([...by.keys()], MOST)) {
    const sent = await decide(ids.map((approvalId) => ({ approvalId, decide: yes ? 'approve' as const : 'reject' as const, ...(yes && stampOf.has(approvalId) ? { shown: { stamp: stampOf.get(approvalId)! } } : {}) })))
    for (const id of ids) {
      const a = sent.ok ? sent.data.results.find((x) => x.approvalId === id) : null, mine = by.get(id)!, r = a ? answered(a, yes) : null
      Object.assign(out.rows, all(mine, r ? { ...r.said, words: r.said.ok ? r.said.words : serverWords(r.said.words) } : { ok: false, words: sent.ok ? NO_ANSWER : serverWords(sent.words) }))
      if (r) { out.queued.push(...r.queued.map((q) => ({ ...q, rows: mine }))); if (r.code) out.codes.push(id); if (r.known) out.known = true }
    }
  }
  return { ...out, queued: byPress(out.queued, (a, b) => ({ ...a, rows: [...a.rows, ...b.rows.filter((x) => !a.rows.includes(x))] })) }
}
/** A no that is taken back: the question of the rule waits again. */
export async function askAgain(rows: readonly Row[]): Promise<Record<string, RowSaid>> {
  const ids = questions(rows), sent = await decideAsks(ids.map((id) => ({ id: id.replace(/^suggestion:/, ''), kind: 'restore' as const })))
  return Object.fromEntries(rows.map((r) => { const a = sent.ok ? sent.results.find((x) => x.id === r.w.waiting!.approvalId.replace(/^suggestion:/, '')) : null; return [r.id, a?.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: sent.ok ? a?.error ?? 'Not taken back' : sent.words }] }))
}

export async function skipIds(ids: readonly string[], days: SkipSpan, safe = false): Promise<Record<string, RowSaid>> {
  const out = await skip(ids, days, safe ? KEPT_SAFE : undefined)
  return all(ids, out.ok ? { ok: true, words: 'Skipped' } : { ok: false, words: serverWords(out.words) })
}
/** Back in the list; the answer remembers the very skips, so that "Take back" puts the same ones there again. */
export async function unskipIds(ids: readonly string[]): Promise<{ rows: Record<string, RowSaid>; reopen: string[] }> {
  const out = await unskip(ids)
  return { rows: all(ids, out.ok ? { ok: true, words: 'Back in the list' } : { ok: false, words: serverWords(out.words) }), reopen: out.ok ? out.data.undo?.body?.reopen ?? [] : [] }
}
export async function reopen(ids: readonly string[], skips: readonly string[]): Promise<Record<string, RowSaid>> {
  const out = await reopenSkips(skips)
  return all(ids, out.ok ? { ok: true, words: 'Skipped again' } : { ok: false, words: serverWords(out.words) })
}

/** Takes one line of the history back: the change set it belongs to, or the one change. */
export async function takeBackLine(it: HistoryItem): Promise<RowSaid> {
  const out = it.changeId ? await undoChange(it.changeId) : it.changeSetId ? await undoSet(it.changeSetId) : null
  if (!out) return { ok: false, words: it.undo.why || 'Nothing is left to take back' }
  return out.ok ? { ok: true, words: 'Taken back' } : { ok: false, words: serverWords(out.words) }
}
