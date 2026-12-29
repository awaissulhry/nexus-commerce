'use client'

/** One account: who, what we read, what we send, does it work, one button; under it the steps that are still open. */
import { useState } from 'react'
import { Check, CheckCircle2, CircleAlert, CircleDashed, Copy, ExternalLink, Lock, MoreHorizontal, Radio, TriangleAlert, Undo2 } from 'lucide-react'
import type { SourceView } from '@nexus/shared/messages'
import { Menu, useToast, type MenuItemDef } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { copyWords } from '../../_lib/clipboard'
import { rowTime } from '../../_lib/timeWords'
import { ChannelMark } from '../../_parts/ChannelMark'
import { openSteps, readLine, showsSteps, stateOf, waits, type RowState } from './settingsModel'
import type { Sources } from './useSources'
import s from './settings.module.css'

const ICON: Record<RowState['tone'], typeof Lock> = { success: CheckCircle2, warning: TriangleAlert, danger: CircleAlert, locked: Lock, neutral: CircleDashed }

export function StateMark({ words, tone }: RowState) {
  const Icon = ICON[tone]
  return <span className={s.state} data-tone={tone}><Icon size={15} aria-hidden /><span>{words.replace(/(\d) (?=min|h|days)/g, '$1\u00a0')}</span></span>
}

/** What happened, with Undo beside it; pressed once, it says how it ended. */
function Undoable({ words, undo }: { words: string; undo: () => Promise<boolean> }) {
  const [step, setStep] = useState<'ready' | 'busy' | 'done'>('ready')
  if (step === 'done') return <>It is as it was.</>
  const press = async () => { setStep('busy'); setStep((await undo()) ? 'done' : 'ready') }
  return <span className={s.undo}>{words}<Button size="sm" variant="quiet" heldReason={step === 'busy' ? 'Putting it back…' : null} onClick={() => void press()}><Undo2 size={13} aria-hidden />Undo</Button></span>
}

export interface AccountRowProps {
  source: SourceView
  now: Date
  busy: boolean
  /** Why nothing can be changed; null = it can. */
  held: string | null
  connecting: boolean
  actions: Pick<Sources, 'setUp' | 'change' | 'test'>
  onConnect: () => void
  onSendingAddress: () => void
}

export function AccountRow({ source, now, busy, held, connecting, actions, onConnect, onSendingAddress }: AccountRowProps) {
  const { toast } = useToast()
  const [shown, setShown] = useState(false)
  const steps = source.steps ?? []
  const open = source.isOn && (showsSteps(source) || (shown && steps.length > 0))
  const waiting = busy ? 'One moment…' : null
  const copy = async (text: string) => {
    if (await copyWords(text)) toast(`Copied: ${text}`, 'success')
    else toast(`The browser did not let Nexus copy. The address is: ${text}`, 'warning', { duration: 12_000 })
  }
  const flip = async (isOn: boolean) => {
    if (!(await actions.change(source, { isOn }))) return
    toast(<Undoable words={isOn ? `${source.label}: it is read again.` : `${source.label}: switched off. Its messages are not read any more.`} undo={() => actions.change(source, { isOn: !isOn })} />, 'success', { duration: 10_000 })
  }

  const items: MenuItemDef[] = source.id.startsWith('new:') ? [] : [
    ...(source.address ? [{ id: 'copy', label: 'Copy our reading address', description: source.address, onSelect: () => void copy(source.address!) }] : []),
    ...(steps.length > 0 && !showsSteps(source) ? [{ id: 'steps', label: shown ? 'Hide the steps' : 'Show the steps', onSelect: () => setShown(!shown) }] : []),
    ...(source.kind === 'AMAZON_MAIL' ? [{ id: 'sending', label: 'Change our sending address', description: held ?? source.sendingAddress ?? 'None yet', disabled: !!held, onSelect: onSendingAddress }] : []),
    ...(source.kind === 'WHATSAPP_API' ? [{ id: 'number', label: 'Change our WhatsApp number', description: held ?? source.sendingAddress ?? 'None yet', disabled: !!held, onSelect: onSendingAddress }] : []),
    source.isOn
      ? { id: 'off', label: 'Switch off', description: held ?? 'Nexus stops reading this account', disabled: !!held, onSelect: () => void flip(false) }
      : { id: 'on', label: 'Switch on', description: held ?? 'Nexus reads this account again', disabled: !!held, onSelect: () => void flip(true) },
  ]

  return (
    <article className={s.account} data-open={open && (openSteps(source) > 0 || waits(source)) ? '' : undefined} data-tone={stateOf(source).tone === 'danger' ? 'danger' : undefined} aria-label={`${source.label}, ${source.place ?? ''}`}>
      <div className={s.line}>
        <div className={s.who}><ChannelMark channel={source.channel ?? ''} /><span className={s.two}><b title={source.label}>{source.label}</b><span title={source.place}>{source.place}</span></span></div>
        <span className={s.two}><span className={s.label}>We read</span><span className={s.main}>{source.read?.live && <Radio size={13} aria-hidden />}{source.read?.words}</span><span>{readLine(source, now)}</span></span>
        <span className={s.two}><span className={s.label}>We send</span><span className={s.main} title={source.send?.words}>{source.send?.locked && <Lock size={12} aria-hidden />}<span>{source.send?.words}</span></span><span title={source.send?.detail}>{source.send?.detail}</span></span>
        <StateMark {...stateOf(source)} />
        <span className={s.act}>
          <MainButton source={source} held={held ?? waiting} connecting={connecting} actions={actions} onConnect={onConnect} onNumber={onSendingAddress} />
          {items.length > 0 && <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More for ${source.label}, ${source.place ?? ''}` }} items={items} />}
        </span>
      </div>
      {open && (
        <div className={s.steps}>
          {source.why && <p>{source.why}</p>}
          {steps.length > 0 && source.kind !== 'EBAY_API' && (
            <ol>{steps.map((step, i) => (
              <li key={step.id}>
                <span className={s.num} data-done={step.done ? '' : undefined}>{step.done ? <Check size={12} aria-hidden /> : i + 1}</span>
                <div className={s.step}>
                  <span>{step.words}{step.done && <span className={s.label}> (done)</span>}</span>
                  {step.copy && <Button size="xs" onClick={() => void copy(step.copy!)}><Copy size={12} aria-hidden />{step.copy}</Button>}
                  {step.by === 'NEXUS'
                    ? !step.done && !waits(source) && <Button size="xs" heldReason={held ?? waiting ?? source.action?.held} onClick={() => void actions.test(source)}>Test</Button>
                    : (step.id === 'sending' || !step.done) && <Button size="xs" variant="quiet" heldReason={held ?? waiting} onClick={() => void actions.change(source, { step: { id: step.id, done: !step.done } })}>{step.done ? 'Not done yet' : 'I did this'}</Button>}
                </div>
              </li>
            ))}</ol>
          )}
          {waits(source) && <p role="status" className={s.waits}><Radio size={13} aria-hidden />Nexus waits for the next mail (since {rowTime(source.testAskedAt!, now)}). You can leave this page.</p>}
        </div>
      )}
    </article>
  )
}

/** The one button of the row, as the server says it. */
function MainButton({ source, held, connecting, actions, onConnect, onNumber }: Pick<AccountRowProps, 'source' | 'connecting' | 'actions' | 'onConnect'> & { held: string | null; onNumber: () => void }) {
  const action = source.action
  if (!action) return null
  const reason = held ?? action.held
  switch (action.kind) {
    case 'OPEN': return <Button asChild size="sm" variant="primary"><a href={action.url ?? '#'} target="_blank" rel="noopener noreferrer">{action.words}<ExternalLink size={13} aria-hidden /></a></Button>
    case 'CONNECT': return <Button size="sm" variant="primary" heldReason={connecting ? 'The sign-in window is open.' : reason} onClick={onConnect}>{action.words}<ExternalLink size={13} aria-hidden /></Button>
    case 'SETUP': return <Button size="sm" variant="primary" heldReason={reason} onClick={() => (source.kind === 'WHATSAPP_API' ? onNumber() : void actions.setUp(source))}>{action.words}</Button>
    default: return <Button size="sm" heldReason={reason ?? (waits(source) ? 'Nexus waits for the next mail already.' : null)} onClick={() => void actions.test(source)}>{action.words}</Button>
  }
}
