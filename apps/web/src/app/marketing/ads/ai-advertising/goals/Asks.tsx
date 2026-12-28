'use client'

/**
 * The questions of goals: of their plans and of the two rules that were made with each. Tick, then one yes or one no; what became of it
 * and "Stop" stand in the same bar. The same questions stand on Suggestions, and an answer here is an answer there.
 */
import { useMemo, useState, type ReactNode } from 'react'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { Banner, type MenuItemDef } from '@/design-system/components'
import { Checkbox, Skeleton } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { SaidTag } from '../../_parts/SaidTag'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { valueWords } from '../../_today/values'
import { KIND_ONE, nameWords, nextWords, noYesWords, whereWords, whyWords } from '../../suggestions/ask'
import type { Questions } from '../../suggestions/useQuestions'
import { YesBar } from '../../suggestions/YesBar'

/** Which goal a question belongs to: by its plan, or by one of its rules. */
export const asksOf = (all: readonly AdsTodayAsk[], ids: ReadonlySet<string>): AdsTodayAsk[] => all.filter((a) => (a.by.kind === 'goal' || a.by.kind === 'rule') && a.by.id !== null && ids.has(a.by.id))

export function Asks({ asks, s, held, test, nameOf, nothing }: { asks: readonly AdsTodayAsk[]; s: Questions; held: string | null; test: boolean; /** The goal of a question, when goals stand together. */ nameOf?: (a: AdsTodayAsk) => string; nothing: ReactNode }) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()), [said, setSaid] = useState<{ tone: 'success' | 'danger'; title: string } | null>(null), waiting = asks.filter((a) => !s.told.get(a.id)?.ok), can = useMemo(() => asks.filter((a) => !noYesWords(a)), [asks])
  const picked = waiting.filter((a) => !off.has(a.id)), broken = s.broken.length > 0, all = waiting.length > 0 && picked.length === waiting.length
  const say = (what: 'no' | 'quiet', list: readonly AdsTodayAsk[], days: number | null = null) => { setSaid(null); void s.say(what, list, days, true) }
  const quiet: MenuItemDef[] = [{ id: '7', label: 'Quiet for 7 days', onSelect: () => say('quiet', picked, 7) }, { id: '30', label: 'Quiet for 30 days', onSelect: () => say('quiet', picked, 30) }]
  const stop = async () => { const { n, late } = await s.stop(s.canStop); setSaid(late ? { tone: 'danger', title: late } : { tone: 'success', title: `Stopped. Nothing was sent, and ${n === 1 ? 'the question waits' : `${n} questions wait`} again.` }) }
  const undo = async () => { const why = await s.undo(asks.filter((a) => s.big?.ids.includes(a.id))); setSaid(why ? { tone: 'danger', title: why } : null) }
  if (s.reading.length > 0 && !asks.length) return <Skeleton height={220} />
  return (
    <div className="ads-col ads-gap">
      {broken && <NotRead what="Some of the questions" onRetry={s.again}>This does not mean that none waits. Nothing happens without your yes.</NotRead>}
      {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)} />}
      {!asks.length ? !broken && <p className="ads-sub">{nothing}</p> : <>
        {waiting.length > 1 && <Checkbox checked={all} ref={(el) => { if (el) el.indeterminate = !all && picked.length > 0 }} onChange={(e) => setOff(e.target.checked ? new Set() : new Set(waiting.map((a) => a.id)))} label={`All ${waiting.length}`} />}
        <Table label="Questions that wait" columns={['', 'What', ...(nameOf ? ['Goal'] : []), 'Now → new', 'Why']} widths={nameOf ? ['5%', '32%', '18%', '18%', '27%'] : ['5%', '38%', '22%', '35%']} align={nameOf ? [undefined, undefined, undefined, undefined, 'left'] : [undefined, undefined, undefined, 'left']}
          rows={asks.map((a) => { const told = s.told.get(a.id), no = noYesWords(a); return { id: a.id, cells: [
            told?.ok ? '' : <Checkbox key="c" checked={!off.has(a.id)} aria-label={`Tick ${nameWords(a)}`} onChange={(e) => setOff((x) => { const n = new Set(x); if (e.target.checked) n.delete(a.id); else n.add(a.id); return n })} />,
            <span key="n" className="ads-two-line ads-i-long"><b>{nameWords(a)}</b><em>{[...new Set([KIND_ONE[a.kind], whereWords(a)])].join(' · ')}</em></span>, ...(nameOf ? [nameOf(a)] : []),
            told && !told.fresh ? <SaidTag key="t" ok={told.ok} words={told.words} /> : a.next ? `${a.now ? `${valueWords(a.now, a.currency)} → ` : ''}${a.does === 'goal' ? 'about ' : ''}${nextWords(a, null)}` : '–', <span key="w" className="ads-two-line ads-i-long"><span>{whyWords(a)}</span>{told?.fresh ? <em className="ads-t-bad">{told.words}</em> : no && <em>{no}</em>}</span>] } })} />
        <YesBar s={s} picked={picked} of={waiting.length} heldYes={null} held={held} test={{ amazon: test, ebay: false }} onYes={(list) => { setSaid(null); void s.yes(list, () => null, true).then((t) => { const moved = [...t].flatMap(([id, x]) => (x.fresh || x.read ? [id] : [])); if (moved.length) setOff((o) => new Set([...o, ...moved])) }) }} onNo={() => say('no', picked)} quiet={quiet} onStop={() => void stop()} onUndo={() => void undo()} onGood={s.settle} />
        <p className="ads-sub">{can.some((a) => a.does === 'goal') ? '“About”: a goal counts it again at your yes. ' : ''}A no holds for 7 days. To write a number of your own: <AdsLink className="ads-link" href="/marketing/ads/suggestions?tab=ai">Suggestions</AdsLink>.</p>
      </>}
    </div>
  )
}
