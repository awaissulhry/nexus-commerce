'use client'

/**
 * Everything a page changes about a rule, and the small windows in between: a new mode, a new place, archive, bring back,
 * take back what a rule did. Nothing writes on the first press: a window says what goes and how many, then the server's own
 * answer stands line by line. When all of it went, the window closes and one line above the list says so, with the way back;
 * when something was refused, the window stays with the reason. What differs from page to page comes with `RulePage`.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { ReviewChangesModal, type ReviewChange, type ReviewConflict, type ReviewResult, type ReviewState } from '@/design-system/patterns'
import { emitAdsChange } from '../_shared/adsBus'
import { MODE_WORD, type BidMode, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { EndWindow, nameOf, type Ending } from './EndWindow'
import type { RulePage } from './page'
import { saveScope, type Outcome, type ScopeValue } from './ruleApi'
import { modeConflicts, type ModeDraft } from './ruleChanges'

/** What just happened, for the line above the list, with the way back. */
export interface Said { tone: 'success' | 'warning'; words: string; back?: () => Promise<{ tone: 'success' | 'warning'; words: string }> }
export type Results = Record<string, ReviewResult>
type Undo = (() => Promise<Results>) | null

/** A new place for one rule, looked at and saved together with its mode. */
export interface WhereChange { id: string; name: string; was: ScopeValue; next: ScopeValue; lines: ReviewChange[] }
/** Something else to look at and save in the same window: a check that is taken back, a campaign of the Brain. */
export interface Look {
  title: string; lines: ReviewChange[]; summary: string; labels?: { next?: string; undo?: string }; saveLabel: string; verb: string; ack?: string
  /** Read again before it can be saved; what it answers holds the button. */
  check?: () => Promise<string | null>
  /** `step` counts the lines on the screen. Null: something else took over (a code is asked), nothing is said yet. */
  save: (step: () => void) => Promise<{ results: Results; words: string; undo?: Undo } | null>
}
type Review = { kind: 'mode'; draft: ModeDraft; where: WhereChange | null } | { kind: 'look'; look: Look }

export const say = (out: Outcome, good: string): ReviewResult => (out.ok ? { ok: true, words: good } : { ok: false, words: out.words })
/** What was not done, in one sentence: "Refused: …" once for each reason. */
export const failed = (r: Results) => { const bad = Object.values(r).filter((x) => !x.ok); return bad.length ? `${bad.length} not done: ${[...new Set(bad.map((x) => x.words))].join(' ')}` : '' }

export function useRuleTasks({ page, byId, freshRules, keeps, after, onSaid, clearDraft }: {
  page: RulePage
  byId: ReadonlyMap<string, BidRuleRow>
  /** Read the rules again before a mode is saved: somebody else may have changed one. */
  freshRules: () => Promise<{ rules: BidRuleRow[] } | null>
  /** Rules that are not in that read (another shop): nobody asks if they changed. */
  keeps?: (id: string) => boolean
  /** After a change: read again. */
  after: () => Promise<unknown>
  onSaid: (s: Said | null) => void
  clearDraft: (ids: string[]) => void
}) {
  const [review, setReview] = useState<Review | null>(null), [state, setState] = useState<ReviewState>({ phase: 'ready' }), [problems, setProblems] = useState<string[]>([])
  const [back, setBack] = useState<Undo>(null), [undoing, setUndoing] = useState(false), [ending, setEnding] = useState<Ending | null>(null), [busy, setBusy] = useState(false)

  const changed = useCallback(async () => { emitAdsChange('ads.rule.changed'); await after() }, [after])
  const open = (r: Review) => { onSaid(null); setProblems([]); setBack(null); setReview(r) }
  const close = useCallback(() => { setReview(null); setState({ phase: 'ready' }); setBack(null); setProblems([]) }, [])

  const askModes = async (draft: ModeDraft, where: WhereChange | null = null) => {
    open({ kind: 'mode', draft, where }); setState({ phase: 'reading' })
    const fresh = await freshRules()
    if (!fresh) { setState({ phase: 'failed', error: 'The rules could not be read again. Nothing is saved.' }); return }
    const conflicts: ReviewConflict[] = modeConflicts(Object.fromEntries(Object.entries(draft).filter(([id]) => !keeps?.(id))), byId, new Map(fresh.rules.map((r) => [r.id, r])))
    setState({ phase: 'ready', conflicts })
  }
  const askLook = async (look: Look) => {
    open({ kind: 'look', look })
    if (!look.check) { setState({ phase: 'ready' }); return }
    setState({ phase: 'reading' })
    try { const no = await look.check(); setProblems(no ? [no] : []); setState({ phase: 'ready' }) } catch (e) { setState({ phase: 'failed', error: (e as Error).message }) }
  }

  const lines = useMemo((): ReviewChange[] => (!review ? [] : review.kind === 'mode' ? [...(review.where?.lines ?? []), ...page.review(review.draft, byId)] : review.look.lines), [review, byId, page])

  const finish = async (results: Results, words: string, undo: Undo) => {
    const bad = Object.values(results).some((r) => !r.ok)
    if (bad) { setBack(() => (Object.values(results).some((r) => r.ok) ? undo : null)); setState({ phase: 'done', results }) }
    else { close(); onSaid({ tone: 'success', words, ...(undo ? { back: async () => { const r = await undo(); await changed(); const no = failed(r); return no ? { tone: 'warning' as const, words: no } : { tone: 'success' as const, words: 'Taken back. All is as before.' } } } : {}) }) }
    await changed()
  }

  const save = async () => {
    if (!review) return
    let done = 0
    const step = () => setState({ phase: 'saving', done: ++done })
    setState({ phase: 'saving', done })
    if (review.kind === 'look') {
      const out = await review.look.save(step)
      if (out) await finish(out.results, out.words, out.undo ?? null)
      else setState({ phase: 'ready' })
      return
    }
    const results: Results = {}, backs = new Map<string, { was: BidMode; back?: () => Promise<Outcome> }>(), { where } = review
    // The place first: a rule never works alone in the old place while the new one is refused.
    const placed = where ? await saveScope(where.id, where.next) : null
    if (where && placed) for (const l of where.lines) { results[l.id] = say(placed, 'Saved'); step() }
    for (const l of lines.filter((x) => !where?.lines.includes(x))) {
      const row = byId.get(l.id), next = review.draft[l.id]
      if (!row || !next) continue
      const out: Awaited<ReturnType<RulePage['write']['mode']>> = placed && !placed.ok ? { ok: false, words: 'Not saved: its new place was refused' } : await page.write.mode(row, next)
      results[l.id] = say(out, 'Saved')
      if (out.ok) backs.set(l.id, { was: row.mode.set, back: out.back })
      step()
    }
    const ids = [...backs.keys()]
    clearDraft(ids)
    await finish(results, where ? `“${where.name}” is saved.` : ids.length === 1 ? `“${byId.get(ids[0]!)?.name ?? 'The rule'}” is on ${MODE_WORD[review.draft[ids[0]!]!]}.` : `${ids.length} rules have a new mode.`, async () => {
      const r: Results = {}
      if (where && placed?.ok) { const b = say(await saveScope(where.id, where.was), 'As before'); for (const l of where.lines) r[l.id] = b }
      for (const [id, b] of backs) r[id] = b.back ? say(await b.back(), `Back on ${MODE_WORD[b.was]}`) : { ok: false, words: 'What it was is not known: pick its mode again' }
      return r
    })
  }

  const undoNow = async () => {
    if (!back || undoing) return
    setUndoing(true)
    const r = await back()
    setUndoing(false); setBack(null)
    setState((s) => (s.phase === 'done' ? { phase: 'done', results: { ...s.results, ...r } } : s))
    await changed()
  }

  // ── archive, bring back ──
  const end = async () => {
    if (!ending || busy) return
    setBusy(true)
    const { rows, to } = ending, results: Results = {}, ok: Array<{ row: BidRuleRow; out: Outcome }> = []
    for (const row of rows) {
      const out = to === 'archive' ? await page.write.archive(row) : await page.write.unarchive(row)
      results[row.id] = say(out, '')
      if (out.ok) ok.push({ row, out })
    }
    setBusy(false); setEnding(null)
    const no = failed(results), one = ok.length === 1, names = nameOf(ok.map((x) => x.row))
    onSaid({
      tone: no ? 'warning' : 'success',
      words: [ok.length ? (to === 'archive' ? `${names} ${one ? 'is' : 'are'} in the archive.` : `${names} ${one ? 'is' : 'are'} back, and Off.`) : '', no].filter(Boolean).join(' '),
      ...(ok.length ? { back: async () => {
        const r: Results = {}
        for (const { row, out } of ok) r[row.id] = say(to === 'archive' ? await page.write.restore(row, out) : await page.write.archive(row), '')
        await changed()
        const bad = failed(r)
        return bad ? { tone: 'warning' as const, words: bad } : { tone: 'success' as const, words: to === 'archive' ? `${names} ${one ? 'is' : 'are'} back${one ? `, on ${MODE_WORD[ok[0]!.row.mode.set]}` : ', as before'}.` : `${names} ${one ? 'is' : 'are'} in the archive again.` }
      } } : {}),
    })
    await changed()
  }

  const raises = lines.filter((l) => l.raise).length, look = review?.kind === 'look' ? review.look : null
  const node: ReactNode = <>
    {review && <ReviewChangesModal open changes={lines} state={state} problems={problems} onSave={() => void save()} onClose={close} onDone={close} onUndo={back ? () => void undoNow() : undefined} undoing={undoing}
      title={look?.title} summary={look ? look.summary : 'It counts from the next check. Nothing goes to the shop now.'} labels={{ undo: 'Take back', ...look?.labels }}
      saveLabel={look ? look.saveLabel : `Save ${lines.length}`} doneVerb={look?.verb ?? 'saved'} ackLabel={!raises ? undefined : look ? look.ack : page.sure(raises > 1)}
      onRetry={review.kind === 'mode' ? () => void askModes(review.draft, review.where) : () => void askLook(review.look)} />}
    {ending && <EndWindow {...ending} stays={page.stays(ending.rows.length === 1)} busy={busy} onClose={() => setEnding(null)} onDo={() => void end()} />}
  </>

  return {
    node, busy: !!(review || ending), askModes, askLook, finish, setPhase: setState, changed,
    askArchive: (rows: BidRuleRow[]) => { onSaid(null); setEnding({ rows, to: 'archive' }) }, askRestore: (rows: BidRuleRow[]) => { onSaid(null); setEnding({ rows, to: 'list' }) },
  }
}
export type RuleTasks = ReturnType<typeof useRuleTasks>
