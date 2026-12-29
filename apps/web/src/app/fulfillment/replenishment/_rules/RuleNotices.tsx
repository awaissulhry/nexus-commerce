'use client'

/**
 * Rules › Automation — how the notice of a rule ("Notify operators") reaches people: the bell of everybody who may run
 * Replenishment, one entry a day for each rule; and a mail once a day for each rule, only to a person who switches it on here or in
 * My account › My alerts. Born off. GET / PUT /api/settings/my-alerts: always the signed-in person's own switch.
 */
import { useState } from 'react'
import { Card, useToast } from '@/design-system/components'
import { Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { answerError } from '../_plan/planWords'
import s from './rules.module.css'

const URL = '/api/settings/my-alerts'
export interface MyRuleNotice { ruleNotice?: { mail: boolean; forMe: boolean }; mailsLeave?: boolean }

/** What stands beside the switch, and why it is held. */
export function noticeWords(mine: MyRuleNotice | null, error: string | null): { sub: string; held: string | null } {
  if (!mine?.ruleNotice) return { sub: error ? 'Your own switch could not be read.' : 'Reading your own switch…', held: error ? 'It could not be read' : 'Reading…' }
  if (!mine.ruleNotice.forMe) return { sub: 'Notices of rules are for people who may run Replenishment.', held: 'You need the right to run Replenishment' }
  return { sub: mine.mailsLeave ? 'Once a day for each rule that did something. Only you get it; the others choose for themselves.' : 'No mail can leave yet: your choice is kept, and the mails begin when an owner sets them up in Settings, Mail.', held: null }
}

export function RuleNotices() {
  const { toast } = useToast()
  const read = usePolledList<MyRuleNotice>({ url: URL, intervalMs: 300_000 })
  const [flipped, setFlipped] = useState<boolean | null>(null)
  const words = noticeWords(read.data ?? null, read.error)
  const on = flipped ?? read.data?.ruleNotice?.mail ?? false
  const flip = async (next: boolean) => {
    if (words.held || flipped !== null) return
    setFlipped(next)
    try {
      const res = await fetch(`${getBackendUrl()}${URL}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ruleNoticeMail: next }) })
      if (!res.ok) toast(`Not saved: ${answerError(await res.json().catch(() => null), res.status)}`, 'danger')
      else toast(next ? 'You get a mail when a rule did something.' : 'No more mails about rules.', 'success')
    } catch {
      toast('Nexus did not answer. Look at the switch again.', 'danger')
    } finally {
      await read.refetch()
      setFlipped(null)
    }
  }
  return (
    <Card header="Notices of the rules" description="A rule with “Notify operators” tells everybody who may run Replenishment in the bell: one entry a day for each rule. A rule in dry run tells nobody; look at its runs.">
      <div className={s.mine}>
        <span className={s.cellStack}><b>Also by mail to me</b><span className={s.cellSub}>{words.sub}</span></span>
        <Toggle checked={on} disabled={!!words.held || flipped !== null} title={words.held ?? undefined} aria-label="Also by mail to me" onChange={next => void flip(next)} />
      </div>
    </Card>
  )
}
