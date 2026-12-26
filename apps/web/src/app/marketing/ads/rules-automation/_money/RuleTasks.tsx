'use client'

/**
 * What a person changes about the rules of a money page: how they run, into the archive and back, deleted for ever. A window
 * says first what goes; then the server's answer stands line by line. One line above the list says what is done, with the way back.
 */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { ReviewChange } from '@/design-system/patterns'
import { many } from '../../_parts/money/format'
import { Review } from '../../_parts/money/Review'
import { emitAdsChange } from '../_shared/adsBus'
import { MODE_WORD, type BidMode } from '../bid/rules/bidRulesModel'
import { wordOf, type ModeBefore } from '../_rules/ruleChanges'
import { rulesStand, type Answers } from '../_rules/stands'
import { restoreMode, saveMany } from './saveMode'
import { call } from '../dayparting/_data/api'
import { archivedSay, nextCheck, raises, type ModeDraft, type MoneyKind, type RuleLine } from './rules'
import { refusedLine } from '../../_shared/lostWords'

export interface Said { tone: 'success' | 'warning' | 'danger'; title: string; words: ReactNode; action?: { label: string; run: () => void } }
type Task = { kind: 'modes'; draft: ModeDraft; /** How they stood when they were saved, read from the rules themselves: Undo puts exactly this back. */ before: Map<string, ModeBefore> } | { kind: 'archive' | 'back' | 'delete'; ids: string[] }
const names = (rs: readonly RuleLine[]) => (rs.length === 1 ? `“${rs[0]!.name}”` : many(rs.length, 'rule'))

export function useRuleTasks({ kind, lines, say, after, saved }: { kind: MoneyKind; lines: readonly RuleLine[]; say: (s: Said | null) => void; after: () => void; /** These modes are saved: they leave the draft. */ saved: (ids: string[]) => void }) {
  const [task, setTask] = useState<Task | null>(null), [busy, setBusy] = useState(false)
  const pick = (ids: readonly string[]) => ids.flatMap((id) => lines.find((l) => l.id === id) ?? []), close = () => setTask(null)
  const done = (s: Said) => { say(s); emitAdsChange('ads.rule.changed'); after() }
  /** `lost`: nobody knows if the new mode stands there. It may, so the way back is there too. */
  const modesOnly = async (picks: Array<{ id: string; next: BidMode }>, t: Extract<Task, { kind: 'modes' }>) => {
    const { results: out, before, lost } = await saveMany(picks)
    // Pressed once more after a lost answer, a rule may stand on the new mode already: the first memory is the way back.
    for (const [id, b] of before) if (!t.before.has(id)) t.before.set(id, b)
    if (lost.length) say({ tone: 'warning', title: `Nobody knows how ${names(pick(lost))} ${lost.length === 1 ? 'runs' : 'run'} now`, words: 'No clear answer came. The list shows it after the next reading.', action: { label: 'Take back', run: () => void backAndSay(lost, t) } })
    return out
  }

  /** Back to how they stood before. What did not go back stands above the list, with the way to ask once more. */
  const modesBack = async (ids: readonly string[], t: Extract<Task, { kind: 'modes' }>): Promise<Answers> => {
    const out: Answers = {}
    for (const id of ids) { const was = t.before.get(id), r = was ? await restoreMode(id, was) : { ok: false as const, words: 'What it was is not known: pick its mode again' }; out[id] = r.ok ? { ok: true, words: `Back on ${MODE_WORD[wordOf(was!)]}`, verb: 'taken back' } : { ok: false, words: r.words, verb: 'taken back', ...(r.now ? { stands: { now: r.now } } : r.lost ? { stands: 'unknown' as const } : {}) } }
    const left = ids.filter((id) => !out[id]!.ok), rs = pick(left)
    say(left.length ? { tone: 'warning', title: `${rs.length ? names(rs) : many(left.length, 'rule')} did not go back`, words: [...new Set(left.map((id) => out[id]!.words))].join(' '), action: { label: 'Try again', run: () => void backAndSay(left, t) } } : null)
    return out
  }
  const backAndSay = async (ids: readonly string[], t: Extract<Task, { kind: 'modes' }>) => { const r = await modesBack(ids, t); if (Object.values(r).every((x) => x.ok)) done({ tone: 'success', title: 'Taken back', words: ids.length === 1 ? 'It runs as before.' : 'All of them run as before.' }); else { emitAdsChange('ads.rule.changed'); after() } }

  const archive = async (rs: readonly RuleLine[], into: boolean): Promise<void> => {
    setBusy(true)
    let expiredAsks = 0, cancelledWrites = 0
    const bad: Array<{ l: RuleLine; words: string }> = [], ok: RuleLine[] = []
    for (const l of rs) {
      const r = await call<{ expiredAsks: number; cancelledWrites: number }>('POST', `money-pages/rules/${kind}/${encodeURIComponent(l.id)}/${into ? 'archive' : 'unarchive'}`, {})
      if (r.ok) { ok.push(l); expiredAsks += r.body?.expiredAsks ?? 0; cancelledWrites += r.body?.cancelledWrites ?? 0 } else bad.push({ l, words: r.error })
    }
    setBusy(false); close()
    done({ tone: bad.length ? 'warning' : 'success', title: ok.length ? `${names(ok)} ${ok.length === 1 ? 'is' : 'are'} ${into ? 'in the archive' : 'back, and Off'}` : 'Nothing was changed', words: [into && ok.length ? archivedSay({ expiredAsks, cancelledWrites }) : ok.length ? 'Pick how it runs when you want to use it again.' : '', ...bad.map((b) => `“${b.l.name}”: ${b.words}`)].filter(Boolean).join(' '), ...(into && ok.length ? { action: { label: 'Bring back', run: () => void archive(ok, false) } } : {}) })
  }
  const remove = async (rs: readonly RuleLine[]) => {
    setBusy(true)
    const bad: Array<{ l: RuleLine; words: string }> = []
    for (const l of rs) { const r = await call('DELETE', `automation-rules/${encodeURIComponent(l.id)}`); if (!r.ok) bad.push({ l, words: r.error }) }
    setBusy(false); close()
    const n = rs.length - bad.length, again = bad.map((b) => b.l)
    done(bad.length ? { tone: 'warning', title: `${n} of ${rs.length} ${rs.length === 1 ? 'rule' : 'rules'} ${n === 1 ? 'is' : 'are'} deleted`, words: bad.map((b) => refusedLine(b.l.name, 'is still in the list:', b.words)).join(' '), action: { label: 'Try again', run: () => void remove(again) } } : { tone: 'success', title: `${names(rs)} ${rs.length === 1 ? 'is' : 'are'} deleted`, words: 'What it changed stays as it is.' })
  }

  let win: ReactNode = null
  if (task?.kind === 'modes') {
    const picks = Object.entries(task.draft).flatMap(([id, next]) => { const l = lines.find((x) => x.id === id); return l ? [{ l, next }] : [] }), auto = picks.filter((p) => p.next === 'AUTO').length
    const rows: ReviewChange[] = picks.map(({ l, next }) => ({ id: l.id, where: l.name, what: 'How it runs', now: MODE_WORD[l.rule.mode.set], next: MODE_WORD[next], raise: raises(l.rule.mode.set, next), note: next === 'AUTO' ? `Alone, inside its limits. Next check: ${nextCheck(l.rule)}` : next === 'ASK' ? 'You say yes or no to each change' : next === 'WATCH' ? 'It only writes down what it would do' : l.rule.waiting ? `It does nothing. ${many(l.rule.waiting, 'question')} can get no yes any more` : 'It does nothing' }))
    win = <Review changes={rows} summary="It holds from the next check of the rule. Nothing goes to the shop now." saveLabel={`Save ${picks.length}`} ackLabel={auto ? `I understand: ${auto === 1 ? 'this rule changes' : 'these rules change'} ${kind === 'budget' ? 'budgets' : 'places'} by ${auto === 1 ? 'itself' : 'themselves'} from the next check.` : 'I understand: these rules may now ask for changes.'}
      send={() => modesOnly(picks.map((p) => ({ id: p.l.id, next: p.next })), task)} back={(went) => modesBack(went, task)} says={(r) => rulesStand(rows, r)}
      onSent={(r) => { saved(Object.entries(r).filter(([, x]) => x.ok).map(([id]) => id)); emitAdsChange('ads.rule.changed'); after() }} onClose={close} />
  } else if (task) {
    const rs = pick(task.ids), changed = rs.reduce((a, l) => a + l.rule.last7d.changed, 0), wait = rs.reduce((a, l) => a + l.rule.waiting, 0), title = task.kind === 'archive' ? `Archive ${names(rs)}?` : task.kind === 'back' ? `Bring back ${names(rs)}?` : `Delete ${names(rs)} for ever?`
    const list = rs.length > 1 ? <ul className="ads-mr-names">{rs.map((l) => <li key={l.id}>{l.name}</li>)}</ul> : null, ok = (t: string) => <span className="ads-check ok"><Check size={14} aria-hidden /><span>{t}</span></span>, warn = (t: string) => <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>{t}</span></span>
    win = task.kind === 'archive' ? <Modal open className="ads-m-top low" onClose={close} size="md" title={title} subtitle="It stops, and you can bring it back." footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving' : null} onClick={() => void archive(rs, true)}>Archive</Button></>}><div className="ads-col">{list}{ok('Its history and its settings are kept.')}{wait > 0 && warn(`${many(wait, 'question')} that ${wait === 1 ? 'waits' : 'wait'} for you ${wait === 1 ? 'is' : 'are'} closed.`)}{ok(`${kind === 'budget' ? 'Budgets' : 'Places'} it changed stay as they are now.`)}</div></Modal>
      : task.kind === 'back' ? <Modal open className="ads-m-top low" onClose={close} size="md" title={title} subtitle="It comes back as Off: it does nothing until you pick how it runs." footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving' : null} onClick={() => void archive(rs, false)}>Bring back</Button></>}>{list ?? <p className="ads-sub">Its settings and its history are still there.</p>}</Modal>
      : <Modal open className="ads-m-top low" onClose={close} size="md" title={title} subtitle="Archive hides a rule and keeps all of it. Delete does not." footer={<><Button onClick={close}>Cancel</Button>{rs.some((l) => !l.rule.archived) && <Button heldReason={busy ? 'Saving' : null} onClick={() => void archive(rs.filter((l) => !l.rule.archived), true)}>Archive {rs.length === 1 ? 'it' : 'them'}</Button>}<Button variant="danger" heldReason={busy ? 'Deleting' : null} onClick={() => void remove(rs)}>Delete for ever</Button></>}><div className="ads-col">{list}{warn(`The rule${rs.length === 1 ? '' : 's'}, ${rs.length === 1 ? 'its' : 'their'} history and ${rs.length === 1 ? 'its list' : 'their lists'} of ${many(rs.reduce((a, l) => a + l.rule.campaignIds.length, 0), 'campaign')} are gone. This cannot be taken back.`)}{ok(`${kind === 'budget' ? 'Budgets' : 'Places'} ${rs.length === 1 ? 'it' : 'they'} changed stay as they are now${changed ? ` (${changed} in 7 days)` : ''}.`)}</div></Modal>
  }
  return {
    window: win,
    askModes: (draft: ModeDraft) => setTask({ kind: 'modes', draft, before: new Map() }), askArchive: (ids: string[]) => setTask({ kind: 'archive', ids }), askBack: (ids: string[]) => setTask({ kind: 'back', ids }), askDelete: (ids: string[]) => setTask({ kind: 'delete', ids }),
  }
}
export type RuleTasks = ReturnType<typeof useRuleTasks>
