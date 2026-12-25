'use client'

/** How far Nexus may go with a kind of change or a rule: Off · Watch · Ask me · Auto. The same four words and the same small meter everywhere. */
import type { ReactNode } from 'react'
import type { AdsTodayStep } from '@nexus/shared/ads-today'
import { Listbox } from '@/design-system/components'
import { Tag } from '@/design-system/primitives'
import './today.css'

export const STEPS: ReadonlyArray<{ value: AdsTodayStep; label: string; note: string }> = [
  { value: 'OFF', label: 'Off', note: 'Nexus does nothing here' }, { value: 'WATCH', label: 'Watch', note: 'Writes down what it would do' }, { value: 'ASK', label: 'Ask me', note: 'Each change waits for your yes' }, { value: 'AUTO', label: 'Auto', note: 'Does it alone, inside your limits' },
]
export const stepWord = (s: AdsTodayStep): string => STEPS.find((x) => x.value === s)!.label
export function Meter({ step }: { step: AdsTodayStep }) {
  const n = STEPS.findIndex((s) => s.value === step)
  return <span className="ads-t-meter" aria-hidden>{[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} style={{ height: `${i * 4}px` }} />)}</span>
}
/** The step as it is, to read. */
export const StepIs = ({ step }: { step: AdsTodayStep }) => <span className="ads-t-stepis"><Meter step={step} /><b>{stepWord(step)}</b></span>
/** The step as a small list. `held`: why a step cannot be picked now. */
export function StepPick({ value, onChange, name, held, busy, width = '100%' }: { value: AdsTodayStep; onChange: (s: AdsTodayStep) => void; name: string; held?: Partial<Record<AdsTodayStep, string>>; busy?: boolean; width?: number | string }) {
  return <Listbox size="sm" width={width} disabled={busy} ariaLabel={`${name}: how far may Nexus go`} value={value} onChange={(v) => { if (v !== value) onChange(v as AdsTodayStep) }}
    options={STEPS.map((s) => ({ value: s.value, label: s.label, leading: <Meter step={s.value} />, ...(held?.[s.value] ? { heldReason: held[s.value] } : { note: s.note }) }))} />
}
/** On the page, and not built yet: it says so, and is no button. */
export const Planned = ({ children }: { children?: ReactNode }) => <span className="ads-t-planned">{children}<Tag>Planned</Tag></span>
