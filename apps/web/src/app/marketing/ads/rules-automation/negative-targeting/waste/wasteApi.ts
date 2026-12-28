/**
 * Every read and write of the page Negative targeting about its rows, each through a route that exists (the links in the
 * answers have no `/w/<id>`: `AdsLink` adds it).
 *
 *   GET  /api/advertising/waste/rows · /stopped · /words        a list, read whole
 *   GET  /api/advertising/waste/row/:id · /word/:id             one row: where it runs, what happened
 *   POST /api/advertising/waste/preview { items }               what each change does (writes nothing)
 *   POST /api/advertising/waste/apply { planHash, items }       one request, approved by the person; it runs after its seconds
 *   POST /api/advertising/waste/skip · /unskip                  only in Nexus
 *   POST /api/advertising/waste/waiting/decide                  yes and no
 *   GET  /api/advertising/waste/waiting/:id                     every change of one question
 *   POST /api/advertising/waste/follow-ups/:id/run · /cancel    the blocks that wait until a protection is gone
 *   GET  /api/advertising/waste/protected-words                 the words no rule may block, and their history
 */
import { askedBack } from '../../../_shared/askedBack'
import { addApiParams, type ScopeApi } from '../../_shared/scopeFilter/scopeFilterModel'
import { decideAt, dropOwn, getJson, plainly, send, stopWith, type Sent, type WaitingDecision } from '../../_searches/requests'
import type { WordDetail, WordRow, WordsAnswer } from '../words/wordsTypes'
import type { ApplyAnswer, FollowUpView, PreviewAnswer, ProtectedWords, RowDetail, RowsAnswer, StoppedAnswer, WaitingSteps, WasteItem } from './wasteTypes'

const WASTE = '/api/advertising/waste'
export const DECIDE = `${WASTE}/waiting/decide`

export interface ListQuery { market: string; lists?: ScopeApi | null; show?: string; owner?: string; page?: number; pageSize?: number }
/** The words after "?" of a list. No market: every one. */
export function listSearch(q: ListQuery): string {
  const p = new URLSearchParams()
  if (q.market && q.market !== 'all') p.set('market', q.market)
  addApiParams(p, q.lists)
  for (const [k, v] of [['show', q.show], ['owner', q.owner], ['page', q.page && q.page > 1 ? q.page : null], ['pageSize', q.pageSize]] as const) if (v) p.set(k, String(v))
  const text = p.toString()
  return text ? `?${text}` : ''
}

// The server builds the whole list for each page of it: two big pages are one count of the list instead of four.
const PAGE = 2500, PAGES = 2
/** The pages after the first, at most `PAGES` in all. */
export const morePages = (total: number, size = PAGE, max = PAGES): number[] => Array.from({ length: Math.max(0, Math.min(max, Math.ceil(Math.max(0, total) / size)) - 1) }, (_, i) => i + 2)
/** A list read whole. `cut`: there are more rows than were read. */
async function whole<A extends { rows: Array<{ id: string }>; total: number }>(path: string, q: ListQuery, most = Infinity): Promise<A & { cut: boolean }> {
  const page = (n: number) => getJson<A>(`${WASTE}/${path}${listSearch({ ...q, page: n, pageSize: Math.min(PAGE, most) })}`), first = await page(1), rest = most < PAGE ? [] : await Promise.all(morePages(first.total).map(page))
  // A row that moved to another page while we read stands here once.
  const rows = new Map([first, ...rest].flatMap((a) => a.rows).map((r) => [r.id, r]))
  return { ...first, rows: [...rows.values()], cut: first.total > rows.size }
}
/** `most`: only so many of them, for the count alone. */
export const readRows = (q: ListQuery, most?: number) => whole<RowsAnswer>('rows', q, most)
export const readStopped = (q: ListQuery) => whole<StoppedAnswer>('stopped', q)
export const readWords = (q: ListQuery) => whole<WordsAnswer>('words', { ...q, show: q.show ?? 'all' })
export const readRow = (id: string) => getJson<RowDetail>(`${WASTE}/row/${encodeURIComponent(id)}`)
export const readWord = (id: string, lists?: ScopeApi | null) => getJson<WordDetail>(`${WASTE}/word/${encodeURIComponent(id)}${listSearch({ market: 'all', lists })}`)
export const readSteps = (approvalId: string) => getJson<WaitingSteps>(`${WASTE}/waiting/${encodeURIComponent(approvalId)}`)
export const readProtected = () => getJson<ProtectedWords>(`${WASTE}/protected-words`)
export type { WordRow }

// ── writes ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The most lines of one look, and of one request. */
export const MOST = 200
export const previewItems = (items: readonly WasteItem[]): Promise<Sent<PreviewAnswer>> => send(`${WASTE}/preview`, { items })
/** 200 done · 202 on its way or waiting · 409 something moved since the look. */
export const applyItems = (planHash: string, items: readonly WasteItem[], code?: string): Promise<Sent<ApplyAnswer>> => send(`${WASTE}/apply`, { planHash, items, ...(code ? { code } : {}) }, `waste-apply:${planHash}`)

/** A yes to a rule's card carries its stamp (`shown`): other content since, and nothing is sent. */
export const decide = (decisions: readonly WaitingDecision[], reason?: string) => decideAt(DECIDE, decisions, reason)
/** How a thing of this page is stopped (`_searches/requests.ts`); `follow:` a protection that goes, with the blocks that wait for it. */
const stopPlain = stopWith((id) => dropOwn(id, DECIDE, 'Stopped on the page Negative targeting before it ran'))
export async function stopOne(id: string) {
  if (!id.startsWith('follow:')) return stopPlain(id)
  const removal = id.slice('follow:'.length), after = await followUp(removal, 'cancel')
  // The blocks are asked already: they stop first, then the protection stays.
  if (after?.changeSetId) await stopPlain(`own:${after.changeSetId}`)
  return stopPlain(`own:${removal}`)
}

export type SkipSpan = 7 | 30
export interface SkipAnswer { skipped?: Array<{ rowId: string; until: string }> }
export const skip = (ids: readonly string[], days: SkipSpan, reason?: string): Promise<Sent<SkipAnswer>> => send(`${WASTE}/skip`, { ids, days, ...(reason ? { reason } : {}) }, `waste-skip:${days}:${reason ?? ''}:${ids.join(',')}`)
export const unskip = (ids: readonly string[]): Promise<Sent<{ undo?: { body?: { reopen?: string[] } } | null }>> => send(`${WASTE}/unskip`, { ids }, `waste-unskip:${ids.join(',')}`)
/** Puts back the very skips that were ended: the same end, the same person, the same reason. */
export const reopenSkips = (reopen: readonly string[]): Promise<Sent<SkipAnswer>> => send(`${WASTE}/skip`, { reopen }, `waste-skip-reopen:${reopen.join(',')}`)

/** Takes back one change of the history: a change set as a whole, or one change. */
export const undoSet = async (id: string): Promise<Sent<unknown>> => plainly(await send(`/api/claude/changes/${encodeURIComponent(id)}/undo`, {}, `claude-change-undo:${id}`))
export const undoChange = async (id: string): Promise<Sent<unknown>> => plainly((await askedBack(async (yes) => { const out = await send(`/api/advertising/changes/${encodeURIComponent(id)}/undo`, { reason: 'Taken back on the page Negative targeting', ...yes }); return { out, status: out.ok ? 200 : out.status, body: out.ok ? out.data : out.body } })).out)

/** The blocks that wait until a protection is gone: "now, if it is" with their state, or no more. */
export async function followUp(removalId: string, verb: 'run' | 'cancel'): Promise<FollowUpView | null> {
  const out = await send<FollowUpView>(`${WASTE}/follow-ups/${encodeURIComponent(removalId)}/${verb}`, {})
  return out.ok ? out.data : null
}
/** Runs an approved request whose seconds are over; before that the server says no. */
export const runNow = (approvalId: string): Promise<Sent<unknown>> => send(`/api/agent/fleet/approvals/${encodeURIComponent(approvalId)}/commit`, {})

// ── protected words ────────────────────────────────────────────────────────────────────────────────────────────────

export interface NewWord { term: string; matchType: 'EXACT' | 'PREFIX' | 'CONTAINS'; marketplace: string | null; campaignId: string | null; reason: string | null }
export const protectWord = async (w: NewWord): Promise<Sent<{ item?: { id: string } }>> => plainly(await send('/api/advertising/keyword-protections', { mode: 'WHITELIST', ...w }))
export const unprotectWord = async (id: string): Promise<Sent<unknown>> => plainly(await send(`/api/advertising/keyword-protections/${encodeURIComponent(id)}`, undefined, undefined, 'DELETE'))
