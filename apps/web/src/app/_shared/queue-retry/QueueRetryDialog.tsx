'use client'

/**
 * "Send failed changes again", asked once: the server counts what goes and what stays behind (`dryRun`), the dialog shows
 * it, one press sends. Used by the push queue screen, Stock sync's Push health and the Inbox.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { Button, Skeleton } from '@/design-system/primitives'
import { Banner, KeyValue, Modal } from '@/design-system/components'
import { getBackendUrl } from '@/lib/backend-url'
import { leftOutCount, leftOutLines, retryButton, retryDone, retryKinds, retryTitle, type QueueRetryPlan, type QueueRetryRequest } from './queueRetryModel'
import css from './queueRetry.module.css'

async function post(body: object): Promise<QueueRetryPlan> {
  const response = await fetch(`${getBackendUrl()}/api/outbound-queue/bulk-retry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await response.json().catch(() => null) as (QueueRetryPlan & { error?: string }) | null
  if (!response.ok || !answer) throw new Error(answer?.error ?? `The server answered ${response.status}.`)
  return answer
}

export interface QueueRetryDialogProps {
  request: QueueRetryRequest
  /** What the rows are, in the words of the screen ("Given up · eBay · Price"). */
  scope: string
  onClose: () => void
  /** After the press: the sentence to show, and the page reads again. */
  onDone: (words: string) => void
}

export function QueueRetryDialog({ request, scope, onClose, onDone }: QueueRetryDialogProps) {
  const [plan, setPlan] = useState<QueueRetryPlan | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  // The request of the moment the dialog opened: the list behind it may refresh meanwhile.
  const asked = useRef(request).current

  const count = useCallback(async () => {
    setError(null)
    try { setPlan(await post({ ...asked, dryRun: true })) } catch (e) { setError(e instanceof Error ? e.message : 'The rows could not be counted.') }
  }, [asked])
  useEffect(() => { void count() }, [count])

  const send = async () => {
    if (!plan) return
    setSending(true); setError(null)
    try { onDone(retryDone(await post({ ...asked, askedAt: plan.askedAt }))) } catch (e) { setError(e instanceof Error ? e.message : 'Nothing was sent.'); setSending(false) }
  }

  const left = plan ? leftOutCount(plan) : 0
  return (
    <Modal
      open onClose={onClose} size="md" sheet initialFocus="dialog" busy={!plan && !error} subtitle={scope}
      title={plan ? retryTitle(plan) : 'Send failed changes again'}
      footer={<>
        <Button onClick={onClose}>{plan?.count === 0 ? 'Close' : 'Cancel'}</Button>
        {plan?.count !== 0 && <Button variant="primary" onClick={() => void send()} aria-busy={sending || undefined} disabled={sending} heldReason={!plan && !error ? 'Counting first.' : error && !plan ? 'The rows could not be counted.' : null}>
          <Send size={14} aria-hidden />{sending ? 'Sending' : plan ? retryButton(plan) : 'Send again'}
        </Button>}
      </>}
    >
      <div className={css.stack}>
        {error && <Banner tone="danger" title="That did not work" action={!plan ? <Button size="sm" onClick={() => void count()}>Try again</Button> : undefined}>{error}</Banner>}
        {!plan && !error && <><Skeleton height={34} /><Skeleton height={16} width="70%" /></>}
        {!!plan?.count && <>
          <KeyValue columns={3} items={retryKinds(plan)} />
          <p>Nexus reads each stock number again before it sends. No old number goes out.</p>
        </>}
        {left > 0 && plan && <Banner tone="info" title={`${left} left out`}>{leftOutLines(plan).map((line) => <div key={line}>{line}</div>)}</Banner>}
        {plan?.count === 0 && left === 0 && <p>There is no failed change in this view.</p>}
      </div>
    </Modal>
  )
}
