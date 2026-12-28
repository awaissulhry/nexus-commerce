'use client'

/**
 * Everything the view Searches changes: harvest, yes, no, skip, take back. What a press shows in the row and in the line above
 * the list is the same on every page of searches (`_searches/useActs.tsx`).
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { StepUpModal } from '@/design-system/patterns'
import { emitAdsChange } from '../../_shared/adsBus'
import { useActs, type ActOf, type ActWords, type RowSaid } from '../../_searches/useActs'
import { decideWaiting } from '../_shared/harvestApi'
import type { SkipDays } from '../_shared/types'
import { answered, askAgain, decideRows, harvestNow, skipAsBefore, skipRows, stopOne, undoRows, unskipRows, type Answer } from './harvestCalls'
import { afterAnswer, linesNow, type Newer } from '../../../_shared/waitingList'
import { nameOf, NOW, plural, questions, rowNow, searches, SKIPS, type Row } from './searchModel'

export type Kind = 'harvest' | 'yes' | 'no' | 'keep' | 'undo' | 'skip' | 'unskip' | 'bid'
export type Act = ActOf<Row, Kind>

const WORDS: Record<Kind, ActWords> = {
  harvest: { busy: 'Sending…', row: 'On its way', said: (n, x) => (n === 1 ? `${x} is on its way to Amazon.` : `${searches(n)} are on their way to Amazon.`) },
  yes: { busy: 'Sending…', row: 'On its way', said: (n, x) => (n === 1 ? `Yes: ${x} is on its way to Amazon.` : `Yes to ${searches(n)}: they are on their way to Amazon.`) },
  no: { busy: 'Saving…', row: 'Your no is saved', said: (n, x) => (n === 1 ? `No to ${x}, saved. Nothing goes to the shop.` : `No to ${searches(n)}, saved. Nothing goes to the shop.`) },
  keep: { busy: 'Saving…', row: 'You keep it', said: (n, x) => (n === 1 ? `${x} stays as it is.` : `${searches(n)} stay as they are.`) },
  undo: { busy: 'Sending…', row: 'It goes back', said: (n, x) => (n === 1 ? `${x} goes back: its keyword stops and its blocks open.` : `${plural(n, 'harvest')} go back: the keywords stop and their blocks open.`) },
  skip: { busy: 'Saving…', row: 'Skipped', said: (n, x) => (n === 1 ? `${x} is skipped.` : `${searches(n)} are skipped.`) },
  unskip: { busy: 'Saving…', row: 'Back in the list', said: (n, x) => (n === 1 ? `${x} is back in the list.` : `${searches(n)} are back in the list.`) },
  bid: { busy: 'Sending…', row: 'New bid', said: (_, x) => `The new bid of ${x} is on its way.` },
}
export const actWords = (kind: Kind, days?: SkipDays): string => (kind === 'skip' && days !== undefined ? (days === null ? 'Skipped for good' : `Skipped, ${days} days`) : WORDS[kind].row)


export function useSearchTasks({ after, onLook }: {
  /** Read the rows again. */
  after: () => Promise<unknown>
  /** It cannot go without a look: a new campaign, a limit of your own. */
  onLook: (rows: Row[]) => void
}) {
  const [code, setCode] = useState<{ ids: string[]; rows: Row[]; kind: Kind; busy: boolean; error: string | null } | null>(null)
  // What moved since the page was read stands in the list as the answer says it is, until the list is read again.
  const [newer, setNewer] = useState<Newer<Row>>({}), rowsOf = useCallback((read: readonly Row[]) => linesNow(read, newer, NOW), [newer])
  const renew = useCallback((rows: readonly Row[], changed: Answer['changed']) => { const n = afterAnswer(rows, (r) => rowNow(r, changed)).newer; if (Object.keys(n).length) setNewer((s) => ({ ...s, ...n })) }, [])
  const a = useActs<Row, Kind>({
    words: WORDS, nameOf: (r) => nameOf(r.c), many: searches, stopOne, late: 'You can take it back under “Harvested”.',
    after: async () => { emitAdsChange('ads.suggestion.changed'); await after() }, onCodes: (ids, rows, kind) => setCode({ ids, rows, kind, busy: false, error: null }),
  }), { acts, news, time, now, can, busy, stopping, clear, copy, stop, tell, undoSaid, dropNews, went } = a
  const run = async (kind: Kind, rows: readonly Row[], send: () => Promise<Answer | 'look'>, more?: Parameters<typeof a.run>[3]) => {
    const out = await a.run(kind, rows, async () => { const said = await send(); if (said !== 'look') renew(rows, said.changed); return said }, more)
    if (out === 'look') onLook([...rows])
    return out
  }
  const quiet = (rows: Record<string, RowSaid>): Answer => ({ rows, queued: [], codes: [] })

  const harvest = (rows: readonly Row[]) => run('harvest', rows, () => harvestNow(rows))
  const decide = (rows: readonly Row[], yes: boolean) => {
    const open = rows.filter((r) => r.c.waiting?.kind === 'rule-ask')
    return run(yes ? 'yes' : 'no', rows, () => decideRows(rows, yes), !yes && open.length === rows.length ? { back: { label: 'Take back', run: () => askAgain(rows), done: rows.length === 1 ? 'Taken back: it waits for you again.' : 'Taken back: they wait for you again.' } } : undefined)
  }
  /** A question about a harvest that goes back: keep it, or let it go back. */
  const keep = (rows: readonly Row[]) => run('keep', rows, () => decideRows(rows, false))
  const goBack = (rows: readonly Row[]) => run('undo', rows, async () => {
    const asked = rows.filter((r) => questions([r]).length), own = rows.filter((r) => !asked.includes(r)), out: Answer = { rows: {}, queued: [], codes: [] }
    for (const a of [asked.length ? await decideRows(asked, true) : null, own.length ? await undoRows(own) : null]) if (a) { Object.assign(out.rows, a.rows); out.queued.push(...a.queued); out.codes.push(...a.codes) }
    return out
  })
  const skip = (rows: readonly Row[], days: SkipDays) => run('skip', rows, async () => quiet(await skipRows(rows, days)), { word: actWords('skip', days), back: { label: 'Take back', run: () => unskipRows(rows), done: rows.length === 1 ? 'Taken back: it is in the list again.' : 'Taken back: they are in the list again.' } })
  const unskip = (rows: readonly Row[]) => run('unskip', rows, async () => quiet(await unskipRows(rows)), { back: { label: 'Take back', run: () => skipAsBefore(rows), done: rows.length === 1 ? 'Taken back: it is skipped again.' : 'Taken back: they are skipped again.' } })

  // ── the code of an authenticator app, when the server asks for one ──
  const submitCode = async (text: string) => {
    if (!code) return
    setCode({ ...code, busy: true, error: null })
    const id = code.ids[0]!, out = await decideWaiting([{ approvalId: id, decide: 'approve', code: text }]), r = out.ok ? out.data.results[0] : null
    if (!r?.ok) { setCode({ ...code, busy: false, error: out.ok ? r?.error ?? 'Not approved' : out.words }); return }
    const mine = questions(code.rows).includes(id) ? code.rows.filter((x) => x.c.waiting?.approvalId === id) : code.rows, rest = code.ids.slice(1), a = answered(r, true)
    setCode(rest.length ? { ...code, ids: rest, busy: false, error: null } : null)
    await tell(code.kind, mine, { rows: Object.fromEntries(mine.map((x) => [x.id, a.said])), queued: a.queued.map((q) => ({ ...q, rows: mine.map((x) => x.id) })), codes: [] })
  }
  const node: ReactNode = code && <StepUpModal open title="The code of your authenticator app" sentence="The server asks for it before this goes to Amazon." confirmLabel="Send" busy={code.busy} error={code.error} onSubmit={(c) => void submitCode(c)} onClose={() => setCode(null)} />

  return useMemo(() => ({ acts, news, time, now, can, busy, stopping, node, clear, copy, harvest, decide, keep, goBack, skip, unskip, stop, tell, run, undoSaid, rowsOf, renew, dropNews, went, SKIPS }), [acts, news, time, now, busy, stopping, code, rowsOf]) // eslint-disable-line react-hooks/exhaustive-deps
}
export type SearchTasks = ReturnType<typeof useSearchTasks>
