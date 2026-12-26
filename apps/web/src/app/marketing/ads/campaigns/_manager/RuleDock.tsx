'use client'

/**
 * The rules beside the portfolios: drag one on a line and it works only there. Folded to the edge at the start; Nexus
 * remembers. Every drag also works with a button ("Put it on…"), so a keyboard and a phone can do the same.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronsLeft, ChevronsRight, GripVertical, Pencil, Workflow, X } from 'lucide-react'
import { Listbox, ToolbarButton } from '@/design-system/components'
import { Button, FilterChip, Skeleton } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { MODES, heldHere, kindOf, modeOf, placeWords, readRules, ruleHref, type RuleOnBoard } from './rules'
import { MODE_OF_LEVEL, type RuleLevel } from '../../rules-automation/bid/rules/bidRulesModel'
import { useStep } from '../../rules-automation/_rules/StepUp'
import { refusedLine } from '../../_shared/lostWords'

const KEY = 'nexus-adock:portfolios'
const TONE: Record<string, string> = { Bids: 'var(--nds-viz-cat-1)', Budgets: 'var(--nds-viz-cat-3)', Places: 'var(--nds-viz-cat-4)', Searches: 'var(--nds-viz-cat-2)', Other: 'var(--nds-viz-neutral)' }

export function RuleDock({ open, onOpen, onPlace }: { open: boolean; onOpen: (open: boolean) => void; onPlace: (ruleId: string) => void }) {
  const router = useRouter()
  const [rules, setRules] = useState<RuleOnBoard[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kind, setKind] = useState('All')
  const load = useCallback(() => readRules().then((r) => { setRules(r); setError(null) }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))), [])
  useEffect(() => { void load() }, [load, open])
  // The same memory as the panel of the old page, so it stands as the person left it.
  useEffect(() => { try { if (window.localStorage.getItem(KEY) === 'open') onOpen(true) } catch { /* folded */ } }, [onOpen])
  // The button that was pressed goes away: the keyboard goes on at the other one.
  const pressed = useRef(false), box = useRef<HTMLElement>(null)
  useEffect(() => { if (!pressed.current) return; pressed.current = false; const to = open ? box.current?.querySelector<HTMLElement>('.top button') : document.querySelector<HTMLElement>('.am-dock-edge'); to?.focus() }, [open])
  const fold = (next: boolean) => { pressed.current = true; onOpen(next); try { window.localStorage.setItem(KEY, next ? 'open' : 'collapsed') } catch { /* for this visit */ } }
  // Down with one press; up only after the look and its tick.
  const step = useStep(load, useCallback((why: string, name: string) => setError(refusedLine(name, 'was not changed:', why)), []))
  if (!open) return <Button variant="ghost" className="am-dock-edge" onClick={() => fold(true)} aria-label="Open the rules, to drag them on a line"><ChevronsLeft size={15} aria-hidden /><span>Rules</span><b>{rules?.length ?? '…'}</b></Button>
  const kinds = ['All', ...new Set((rules ?? []).map(kindOf))], list = (rules ?? []).filter((r) => kind === 'All' || kindOf(r) === kind)
  return (<>
    <aside ref={box} className="am-dock" aria-label="Rules">
      <div className="top"><Workflow size={15} aria-hidden /><b>Rules</b><span className="am-small am-sub">{rules?.length ?? ''}</span><span className="am-grow" /><ToolbarButton icon={<ChevronsRight size={15} />} label="Fold to the edge. All rules go on" onClick={() => fold(false)} /></div>
      <p className="am-small am-sub">Drag a rule on a line. Then it works only there.</p>
      {error && <p className="am-small am-over" role="alert">{error} <Button variant="link" inline onClick={() => void load()}>Try again</Button></p>}
      <div className="am-row am-tight">{kinds.map((k) => <FilterChip key={k} pressed={kind === k} onClick={() => setKind(k)}>{k}</FilterChip>)}</div>
      {!rules && !error && <Skeleton height={180} />}
      <ul>{list.map((r) => (
        <li key={r.id} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-nexus-rule', JSON.stringify({ id: r.id, name: r.name })); e.dataTransfer.effectAllowed = 'link' }} style={{ ['--k' as never]: TONE[kindOf(r)] ?? TONE.Other }}>
          <GripVertical size={14} aria-hidden className="grip" />
          <span className="t"><b title={r.name}>{r.name}</b><em title={placeWords(r)}>{placeWords(r)} · {r.week.acted} in 7 d</em></span>
          <ToolbarButton icon={<Pencil size={13} />} label="Change this rule" onClick={() => router.push(ruleHref(r))} />
          <span className="b">
            <Listbox size="xs" width={94} ariaLabel={`Mode of ${r.name}`} value={modeOf(r)} disabled={step.busy === r.id} onChange={(v) => void step.pick(r, MODE_OF_LEVEL[v as RuleLevel])} options={MODES.map(([value, label]) => { const heldReason = value === modeOf(r) ? null : heldHere(r, value); return { value, label, ...(heldReason ? { heldReason } : {}) } })} />
            <Button size="xs" onClick={() => onPlace(r.id)}>{placeWords(r) === 'whole account' ? 'Put it on…' : <><X size={11} aria-hidden /> Change its place…</>}</Button>
          </span>
        </li>
      ))}</ul>
      <Button size="sm" block onClick={() => router.push('/marketing/ads/rules-automation/bid/new-bid')}>New rule</Button>
    </aside>
    {step.window}
  </>)
}
