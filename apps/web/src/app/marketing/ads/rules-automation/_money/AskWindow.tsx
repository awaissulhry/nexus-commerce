'use client'

/** Everything that waits on a money page in one window: a tab for each rule, every line ticked, one yes. */
import { useRef } from 'react'
import { Zap } from 'lucide-react'
import { DetailModal } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { NotRead, ReadingLines } from '../../_parts/states'
import { AskFoot, AskTable, useAsks } from './AskTable'
import type { AskLine } from './asks'
import { heldMode, type MoneyKind, type RuleLine } from './rules'

export const KEEPS: Record<MoneyKind, string> = { budget: 'A no keeps the budget.', placement: 'A no keeps the %.' }
export function AskWindow({ kind, rules, lines, error, onRetry, cut, tab, onTab, held, onAuto, onChanged, onClose }: {
  kind: MoneyKind; rules: readonly RuleLine[]
  /** null: not read yet. */
  lines: readonly AskLine[] | null; error: string | null; onRetry: () => void
  /** The list was cut by the server: how many more there are. */
  cut: number
  tab: string; onTab: (t: string) => void; held: string | null; onAuto: (r: RuleLine) => void; onChanged: () => void; onClose: () => void
}) {
  const a = useAsks(onChanged), seen = useRef(new Set<string>()), all = a.now(lines ?? [])
  // A rule keeps its tab after its last question is answered.
  for (const l of all) seen.current.add(l.rule)
  const groups = rules.filter((r) => seen.current.has(r.id)), at = groups.some((g) => g.id === tab) ? tab : 'all', now = at === 'all' ? all : all.filter((l) => l.rule === at), shown = a.decided?.lines ?? now, rule = groups.find((g) => g.id === at)
  const n = all.length, what = kind === 'budget' ? 'budget change' : 'place change'
  return (
    <DetailModal open onClose={onClose} title={n === 1 ? `1 ${what} waits for you` : `${n} ${what}s wait for you`} subtitle="Take a tick away where you do not agree, or write your own number. A no changes nothing at the shop." activeTab={at} onTabChange={(t) => { a.clear(); onTab(t) }}
      tabs={[{ id: 'all', label: 'All', count: n }, ...groups.map((g) => ({ id: g.id, label: g.name, count: all.filter((l) => l.rule === g.id).length }))]}
      footer={shown.length ? <AskFoot shown={shown} a={a} held={held} keeps={KEEPS[kind]} onDone={onClose} more={rule && !a.decided ? <Button heldReason={held ?? (rule.rule.mode.set === 'AUTO' ? 'It is on Auto already' : heldMode(rule.rule, 'AUTO'))} onClick={() => onAuto(rule)}><Zap size={13} aria-hidden /> Always do this alone…</Button> : undefined} /> : undefined}>
      <div className="ads-col ads-gap">
        {error && !lines && <NotRead what="The questions" onRetry={onRetry}>This does not mean that nothing waits.</NotRead>}
        {!lines && !error && <ReadingLines rows={4} label="the questions" />}
        {cut > 0 && <p className="ads-sub">Only the newest 1,000 questions of all rules are read. Answer some, then the older ones come.</p>}
        {lines && (shown.length ? <AskTable label={`The ${what}s that wait`} lines={shown} a={a} /> : <p className="ads-sub">Nothing waits here. New questions come with the next check of a rule.</p>)}
      </div>
    </DetailModal>
  )
}
