'use client'

/**
 * What-if › "You can look, not change" with "Ask an admin": a person who may not make orders sends the open scenario to the people who may. They get
 * a notice in their bell, no mail; the same scenario sent twice is one notice (apps/api …/replenishment/plan/scenario-ask.service.ts).
 */
import { useCallback, useRef, useState } from 'react'
import { Banner, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { PLAN_API } from './PlanClient'
import { answerError } from './planWords'
import { askHeld, askWords, type AskState } from './askModel'
import type { Scenario } from './whatIfModel'

export function AskBanner({ scenario, narrow }: { scenario: Scenario | null; narrow: boolean }) {
  const { toast } = useToast()
  const url = scenario ? `${PLAN_API}/scenarios/${encodeURIComponent(scenario.id)}/ask` : null
  const read = usePolledList<AskState>({ url, intervalMs: 0 })
  const state = read.data && Array.isArray(read.data.who) ? read.data : null
  const [sending, setSending] = useState(false)
  const busy = useRef(false)
  const ask = useCallback(async () => {
    if (!url || !scenario || busy.current) return
    busy.current = true
    setSending(true)
    try {
      const res = await fetch(`${getBackendUrl()}${url}`, { method: 'POST' })
      const body = (await res.json().catch(() => null)) as (AskState & { sent?: boolean }) | null
      if (!res.ok || !body) toast(`${scenario.name} was not sent: ${answerError(body, res.status)}`, 'danger')
      else toast(body.sent ? `${scenario.name} was sent. They see it in their bell.` : `${scenario.name} was sent already. Nothing was sent again.`, 'success')
    } catch {
      toast(`Not sure if ${scenario.name} was sent: Nexus did not answer. Press again: it is never sent twice.`, 'danger')
    } finally {
      busy.current = false
      setSending(false)
      read.refetch()
    }
  }, [url, scenario, toast, read])

  return (
    <Banner tone="info" title="You can look, not change" action={<Button size="sm" touch={narrow} heldReason={askHeld(scenario, state, sending)} onClick={() => void ask()}>Ask an admin</Button>}>
      Your role can read plans. Changes and orders need the &quot;Run replenishment&quot; permission. {askWords(scenario, state)}
    </Banner>
  )
}
