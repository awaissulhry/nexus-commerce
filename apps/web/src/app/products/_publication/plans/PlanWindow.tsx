'use client'

/**
 * One planned publish: what goes, where, when and in whose name; what became of it, or why it was not sent. Here it gets another hour or
 * is taken back — alone, or with the other products planned in the same press. Nothing in this window sends anything.
 */
import { useId, useRef, useState } from 'react'
import { Button, Checkbox, Pill } from '@/design-system/primitives'
import { Banner, KeyValue, Modal } from '@/design-system/components'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { usePermission } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { publicationRequest } from '../dialog/request'
import { DayAndHour } from './WhenPicker'
import { changedWords, isOpen, PLANS_OFF, sentenceOf, stateOf, together, whenWords, type ChangedAnswer, type PlannedPublish, type PlansAnswer, type WhenChoice } from './plannedModel'
import styles from './planned.module.css'

export const NO_RIGHT = 'Your role may see the plans, but not change them.'

export function PlanWindow({ plan: given, answer, inProduct = false, onChanged, onClose }: { plan: PlannedPublish; answer: PlansAnswer; /** Opened from the product's own window: no way there is offered. */ inProduct?: boolean
  /** Something was written: the caller reads the plans again. */ onChanged(): void; onClose(): void }) {
  const canPublish = usePermission('products.publish')
  // The newest one that was read: after "it was changed in another window" this window shows what it is now, and the next press counts.
  const plan = answer.plans.find(one => one.id === given.id) ?? given
  const others = together(plan, answer.plans)
  const [all, setAll] = useState(others.length > 0)
  const [choice, setChoice] = useState<WhenChoice>({ on: true, day: plan.day < answer.today ? answer.today : plan.day, time: plan.time })
  const [busy, setBusy] = useState<'move' | 'back' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ title: string; left: string[] } | null>(null)
  const sending = useRef(false), whyId = useId()
  const state = stateOf(plan), open = isOpen(plan) && !done
  const picked = [plan, ...(all ? others : [])], movers = picked.filter(one => one.canMove)
  const same = choice.day === plan.day && choice.time === plan.time && plan.status !== 'ASKED'
  const held = !canPublish ? NO_RIGHT : !answer.on ? PLANS_OFF : !choice.time ? 'Choose an hour.' : same ? 'Choose another hour first.' : null

  const press = async (what: 'move' | 'back') => {
    if (sending.current) return
    sending.current = true; setBusy(what); setError(null)
    try {
      const plans = (what === 'move' ? movers : picked).map(({ id, version }) => ({ id, version }))
      const said = await publicationRequest<ChangedAnswer>(`/api/publish-plans/${what === 'move' ? 'move' : 'take-back'}`, 'POST', { plans, ...(what === 'move' ? { day: choice.day, time: choice.time, zone: answer.timeZone } : {}) })
      const words = changedWords(said, what === 'move' ? 'moved' : 'taken back')
      setDone(what === 'move' ? { ...words, title: `${words.title} New hour: ${whenWords(choice.day, choice.time)}.` } : words)
      onChanged()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); onChanged() }
    finally { sending.current = false; setBusy(null) }
  }
  const count = (n: number, one: string) => (n > 1 ? ` ${n} plans` : one)
  const backWords = plan.status === 'ASKED' && !plan.old ? `Close${count(picked.length, ' this plan')}` : `Take back${count(picked.length, '')}`, moveWords = `Move${count(movers.length, ' it')}`

  return <Modal open size="md" title={plan.sku} subtitle={plan.name ?? undefined} onClose={onClose} closeHeld={busy ? 'This window can close once the answer is there.' : null}
    footer={<>
      {open && plan.canMove && held && <span id={whyId} className={`grow ${styles.why}`}>{held}</span>}
      <Button size="sm" disabled={!!busy} onClick={onClose}>{done ? 'Done' : 'Back'}</Button>
      {open && <Button size="sm" variant="secondary" disabled={!!busy || !canPublish} title={canPublish ? undefined : NO_RIGHT} onClick={() => void press('back')}>
        <SteadyWords now={busy === 'back' ? 'One moment…' : backWords} all={[backWords, 'One moment…']} /></Button>}
      {open && plan.canMove && <Button size="sm" variant="primary" disabled={!!busy || !!held} aria-describedby={held ? whyId : undefined} onClick={() => void press('move')}>
        <SteadyWords now={busy === 'move' ? 'Moving…' : moveWords} all={[moveWords, 'Moving…']} /></Button>}
      {!inProduct && plan.here && (done ? !!plan.old : (plan.status === 'ASKED' || !!plan.old) && !plan.canMove) && <Button asChild size="sm" variant="primary"><Link href={`/products/${encodeURIComponent(plan.familyId)}/edit`}>Open the product</Link></Button>}
    </>}>
    <div className={styles.window} aria-busy={!!busy}>
      {error && <Banner tone="danger" title="Nothing was changed">{error}</Banner>}
      {done ? <Banner tone={done.left.length ? 'warning' : 'success'} title={done.title}>{done.left.length > 0 && <ul className={styles.reasons}>{done.left.map(line => <li key={line}>{line}</li>)}</ul>}</Banner> : <>
        <p><Pill tone={state.tone} dot>{state.label}</Pill> {sentenceOf(plan)}</p>
        {plan.why.length > 0 && <ul className={styles.reasons} aria-label={plan.status === 'WAITING' ? 'About this plan' : 'Why it was not sent'}>{plan.why.map(line => <li key={line}>{line}</li>)}</ul>}
        <KeyValue labelCase="sentence" columns={2} items={[{ label: 'When', value: plan.when }, { label: 'In the name of', value: plan.person ?? (plan.old ? 'not written down then' : 'somebody who left') }, { label: 'Where', value: plan.places.join(', ') }, { label: 'What', value: plan.summary }]} />
        {open && plan.canMove && <div className={styles.move}>
          <strong>Another hour</strong>
          <DayAndHour clock={answer} choice={choice} onChange={setChoice} disabled={!!busy || !canPublish || !answer.on} />
          <p className={styles.muted}>The person who moves a plan answers for it: it goes out in their name.</p>
        </div>}
        {open && others.length > 0 && <Checkbox checked={all} disabled={!!busy} onChange={event => setAll(event.target.checked)} label={`Also the ${others.length === 1 ? 'other product' : `${others.length} other products`} planned in the same press`} />}
      </>}
    </div>
  </Modal>
}
