'use client'

/**
 * In the publish window: what is planned for these products already, what this window planned just now (`made`), and the plans that were not
 * sent. Each opens its own window on top.
 */
import { useState } from 'react'
import { Button } from '@/design-system/primitives'
import { Banner } from '@/design-system/components'
import { inOrder, isOpen, needsYou, PROMISE, sentenceOf, type PlannedPublish } from './plannedModel'
import { PlanWindow } from './PlanWindow'
import type { Plans } from './usePlans'
import styles from './planned.module.css'

export function PlannedNotice({ plans, made = [] }: { plans: Plans; made?: readonly PlannedPublish[] }) {
  const [opened, setOpened] = useState<PlannedPublish | null>(null)
  const read = plans.answer?.plans ?? [], fresh = new Set(made.map(plan => plan.id))
  const shown = inOrder([...read, ...made.filter(plan => !read.some(other => other.id === plan.id))].filter(plan => isOpen(plan) || (plan.status === 'SENT' && (!plan.result || needsYou(plan)))))
  return <>
    {shown.map(plan => {
      const asks = needsYou(plan), isNew = fresh.has(plan.id) && plan.status === 'WAITING'
      return <Banner key={plan.id} tone={asks ? 'warning' : isNew ? 'success' : 'info'} title={asks ? `Planned for ${plan.when}, and ${plan.result === 'PART' ? 'only a part went out' : plan.result === 'UNSURE' ? 'the channel has to be looked at' : 'not sent'}: ${plan.places.join(', ')}` : `Planned for ${plan.when}: ${plan.places.join(', ')}`}
        action={<Button size="sm" onClick={() => setOpened(plan)} aria-label={`Open the plan for ${plan.when}`}>{asks ? 'See why' : 'Move or take back'}</Button>}>
        <div className={styles.notice}><p>{plan.summary}. {plan.why[0] ?? (asks ? sentenceOf(plan) : isNew ? PROMISE : 'If you publish these places now, the plan finds the change at its hour, sends nothing and asks you.')}</p></div>
      </Banner>
    })}
    {opened && plans.answer && <PlanWindow key={opened.id} inProduct plan={opened} answer={plans.answer} onChanged={() => void plans.reload()} onClose={() => setOpened(null)} />}
  </>
}
