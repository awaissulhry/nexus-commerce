'use client'

/** "Stop waste alone": the one small part of a negative rule that may run on Auto one day. Off at the start. */
import { Hand, ShieldCheck } from 'lucide-react'
import { Banner, Disclosure, Field } from '@/design-system/components'
import { Button, Input, RadioCard, Toggle } from '@/design-system/primitives'
import { formOfStarter, type Starter, type StopWasteForm, type StopWasteKind } from '../_shared/builder/stopWasteSectionModel'
import { Card } from '../../_parts/Card'
import { Line, upper } from './bits'
import type { WasteKey } from './problems'

const ASKS = ['a protected word', 'a word or a keyword that sold', 'a keyword younger than 30 days', 'a campaign or an ad group younger than 14 days', 'a campaign with more than one product']
/** The start numbers of a choice, money with its cents. */
export function wasteStart(s: Starter, on = false): StopWasteForm { const f = formOfStarter(s, on); return { ...f, spendFloor: f.spendFloor == null ? null : Number(f.spendFloor).toFixed(2) } }
export interface WasteProps {
  step: number
  form: StopWasteForm
  starters: readonly Starter[]
  onForm: (f: StopWasteForm) => void
  bad: Partial<Record<WasteKey, string>>
  /** Why Auto stays closed, and the button that repairs it. */
  held: { why: string; fix: string; onFix: () => void } | null
  /** The person may not see money: the server uses its own number. */
  moneyHidden: boolean
  sign: string
  readOnly?: boolean
}
export function Waste({ step, form: f, starters, onForm, bad, held, moneyHidden, sign, readOnly }: WasteProps) {
  const box = (k: 'windowDays' | 'minClicks' | 'cpaMultiple' | 'spendFloor', more: object = {}) => <Input inputMode="decimal" aria-invalid={!!bad[k]} value={f[k] ?? ''} disabled={readOnly} onChange={(e) => onForm({ ...f, [k]: e.target.value })} {...more} />
  const start = (kind: StopWasteKind) => starters.find((s) => s.kind === kind)
  const pick = (kind: StopWasteKind) => { const s = start(kind); onForm(s ? wasteStart(s, true) : { ...f, kind }) }
  return (
    <Card step={step} title="Stop waste alone" sub="Off at the start. This small, safe part is the only one of a negative rule that may run on Auto one day." right={<Toggle checked={f.on} disabled={readOnly} onChange={(on) => onForm({ ...f, on })} aria-label="Stop waste alone" />}>
      {f.on && <>
        <div className="ads-two" role="radiogroup" aria-label="What Nexus does with waste">
          <RadioCard name="waste-kind" checked={f.kind === 'NEGATE_TERM'} selected={f.kind === 'NEGATE_TERM'} disabled={readOnly} onChange={() => pick('NEGATE_TERM')} title="Block the search" description="Adds an exact block in the ad group. No phrase, no product." />
          <RadioCard name="waste-kind" checked={f.kind === 'PAUSE_KEYWORD'} selected={f.kind === 'PAUSE_KEYWORD'} disabled={readOnly} onChange={() => pick('PAUSE_KEYWORD')} title="Pause the keyword and keep it paused" description="Only our own keywords, never a campaign. Only a person starts it again." />
        </div>
        <Line>The safe test: <b>no order</b> and all four numbers. Late orders count, and days out of stock are left out.</Line>
        <div className="ads-four">
          <Field label="Looks at" hint="14 to 87 days" error={bad.windowDays}>{box('windowDays', { suffix: 'days', inputMode: 'numeric' })}</Field>
          <Field label="Clicks, at least" hint="Nexus asks for more when few visitors buy" error={bad.minClicks}>{box('minClicks', { inputMode: 'numeric' })}</Field>
          <Field label="Spent, at least" hint="Times the cost you want for one order" error={bad.cpaMultiple}>{box('cpaMultiple', { suffix: '×' })}</Field>
          <Field label="With no target" hint={moneyHidden ? 'You may not see money. The standard is used' : 'Spent, at least, when a product has no target'} error={bad.spendFloor}>{moneyHidden || f.spendFloor == null ? <Input value="Standard" readOnly /> : box('spendFloor', { prefix: sign })}</Field>
        </div>
        {held
          ? <Banner tone="warning" title="Auto stays closed for this rule" action={readOnly ? undefined : <Button size="sm" onClick={held.onFix}>{held.fix}</Button>}>{held.why}</Banner>
          : <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>This rule may go on Auto when it is 14 days old, with 10 checks and 1 find. Then at most <b>20 blocks</b> and <b>10 pauses</b> a day for each product.</span></span>}
        <Disclosure summary={<>These always ask you, also on Auto <span className="ads-muted">· {ASKS.length} cases</span></>}><ul className="ads-r-always-ask">{ASKS.map((a) => <li key={a}><Hand size={14} aria-hidden />{upper(a)}</li>)}</ul></Disclosure>
      </>}
    </Card>
  )
}
