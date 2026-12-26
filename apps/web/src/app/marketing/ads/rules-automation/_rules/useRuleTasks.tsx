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
import { MODE_WORD, oneWord, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { EndWindow, nameOf, type Ending } from './EndWindow'
import type { RulePage } from './page'
import { saveModes, type WhereChange } from './modeRows'
import type { Outcome } from './ruleApi'
import { modeConflicts, type ModeDraft } from './ruleChanges'
import { afterBack, linesStand, rulesStand, type Answers } from './stands'

/** What just happened, for the line above the list, with the way back. */
export interface Said { tone: 'success' | 'warning'; words: string; /** When a part did not go back, its answer brings the way back once more. */ back?: () => Promise<Said> }
export type Results = Answers
type Undo = (() => Promise<Results>) | null

export type { WhereChange }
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
    const again = async (): Promise<Said> => { const r = await undo!(); await changed(); const no = failed(r); return no ? { tone: 'warning', words: no, back: again } : { tone: 'success', words: 'Taken back. All is as before.' } }
    if (bad) { setBack(() => undo); setState({ phase: 'done', results }) }
    else { close(); onSaid({ tone: 'success', words, ...(undo ? { back: again } : {}) }) }
    await changed()
  }

  const save = async () => {
    if (!review) return
    setState({ phase: 'saving', done: 0 })
    if (review.kind === 'look') {
      let done = 0
      const step = () => setState({ phase: 'saving', done: ++done })
      const out = await review.look.save(step)
      if (out) await finish(out.results, out.words, out.undo ?? null)
      else setState({ phase: 'ready' })
      return
    }
    const { where, draft } = review, picks = lines.filter((x) => !where?.lines.includes(x)).flatMap((change) => { const row = byId.get(change.id), next = draft[change.id]; return row && next ? [{ row, next, change }] : [] })
    const { results, saved, undo } = await saveModes(page, picks, where, (done) => setState({ phase: 'saving', done }))
    clearDraft(saved)
    await finish(results, where ? `“${where.name}” is saved.` : saved.length === 1 ? `“${byId.get(saved[0]!)?.name ?? 'The rule'}” is on ${MODE_WORD[draft[saved[0]!]!]}.` : `${saved.length} rules have a new mode.`, undo)
  }

  const undoNow = async () => {
    if (!back || undoing) return
    setUndoing(true)
    const r = await back()
    // What did not go back can be asked once more.
    setUndoing(false); if (Object.values(r).every((x) => x.ok)) setBack(null)
    setState((s) => (s.phase === 'done' ? { phase: 'done', results: afterBack(s.results, r) } : s))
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
    const no = failed(results), one = ok.length === 1, names = nameOf(ok.map((x) => x.row)), gone = new Set<string>()
    onSaid({
      tone: no ? 'warning' : 'success',
      words: [ok.length ? (to === 'archive' ? `${names} ${one ? 'is' : 'are'} in the archive.` : `${names} ${one ? 'is' : 'are'} back, and Off.`) : '', no].filter(Boolean).join(' '),
      ...(ok.length ? { back: async function again(): Promise<Said> {
        const r: Results = {}
        for (const { row, out } of ok.filter((x) => !gone.has(x.row.id))) { const b = to === 'archive' ? await page.write.restore(row, out) : await page.write.archive(row); r[row.id] = say(b, ''); if (b.ok) gone.add(row.id) }
        await changed()
        const bad = failed(r)
        return bad ? { tone: 'warning', words: bad, back: again } : { tone: 'success', words: to === 'archive' ? `${names} ${one ? 'is' : 'are'} back${one ? `, on ${MODE_WORD[oneWord(ok[0]!.row).mode.set]}` : ', as before'}.` : `${names} ${one ? 'is' : 'are'} in the archive again.` }
      } } : {}),
    })
    await changed()
  }

  const raises = lines.filter((l) => l.raise).length, look = review?.kind === 'look' ? review.look : null
  const node: ReactNode = <>
    {review && <ReviewChangesModal open changes={lines} state={state} doneLine={state.phase !== 'done' ? undefined : review.kind === 'mode' ? rulesStand(lines, state.results, new Set(review.where?.lines.map((l) => l.id))) : linesStand(lines, state.results)} problems={problems} onSave={() => void save()} onClose={close} onDone={close} onUndo={back ? () => void undoNow() : undefined} undoing={undoing}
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
