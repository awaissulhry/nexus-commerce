'use client'

import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useEffect, useRef, useState } from 'react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { AccountRow } from '@/design-system/components/AccountSwitcher'
import type { BusinessProfile } from '@/app/_shared/ProfileScope'
import { BusinessProfilePicker } from '@/app/_shared/BusinessProfilePicker'
import { getBackendUrl } from '@/lib/backend-url'

interface AssignmentReview {
  eligible: boolean
  version: string
  blockers: string[]
  destinationId: string
  destinationName: string
}

export function AssignAccountProfileDialog({ account, source, onClose, onSaved }: {
  account: AccountRow
  source: BusinessProfile
  onClose: () => void
  onSaved: () => void
}) {
  const [destination, setDestination] = useState<BusinessProfile | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [review, setReview] = useState<AssignmentReview | null>(null)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [assigned, setAssigned] = useState<{ destinationId: string; destinationName: string } | null>(null)
  const inFlight = useRef(false)
  const endpoint = `${getBackendUrl()}/api/workspaces/${encodeURIComponent(source.id)}/accounts/${encodeURIComponent(account.id)}/assignment`
  useEffect(() => {
    setReview(null); setError(null)
    if (!destination) return
    const abort = new AbortController()
    setLoading(true)
    void fetch(`${endpoint}?destinationId=${encodeURIComponent(destination.id)}`, { cache: 'no-store', credentials: 'include', signal: abort.signal }).then(async response => {
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'The assignment could not be reviewed.')
      if (result.destinationId !== destination.id || !Array.isArray(result.blockers) || typeof result.version !== 'string') throw new Error('The assignment review is incomplete. Try again.')
      if (!abort.signal.aborted) setReview(result)
    }).catch(error => { if (!abort.signal.aborted) setError(error instanceof Error ? error.message : 'The assignment could not be reviewed.') })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
  }, [endpoint, destination, revision])
  async function commit() {
    if (inFlight.current || !review?.eligible || !destination || review.destinationId !== destination.id) return
    inFlight.current = true; setBusy(true); setError(null)
    try {
      const response = await fetch(endpoint, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ destinationId: review.destinationId, version: review.version }) })
      const result = await response.json()
      if (!response.ok || !result.assigned) throw new Error(result.error ?? 'The account did not move.')
      setAssigned(result); onSaved()
    } catch (error) { setError(error instanceof Error ? error.message : 'The account did not move.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  const close = () => { if (!inFlight.current) onClose() }
  return <><Modal open title={assigned ? 'The account moved' : `Move ${account.label} to another business?`} size="md" readable onClose={close}
    footer={assigned ? <><Button onClick={close}>Close</Button><Button asChild variant="primary"><a href={`/w/${assigned.destinationId}/channels`}>Open {assigned.destinationName}</a></Button></>
      : <><Button disabled={busy} onClick={close}>Cancel</Button>{destination && (error || (review && !review.eligible)) && <Button disabled={loading || busy} onClick={() => setRevision(value => value + 1)}>Look again</Button>}<Button variant="primary" disabled={loading || busy || !review?.eligible || review.destinationId !== destination?.id} onClick={() => { void commit() }}><SteadyWords now={busy ? 'Moving…' : 'Move the account'} all={['Moving…', 'Move the account']} /></Button></>}>
    {assigned ? <p><strong>{account.label}</strong> belongs to <strong>{assigned.destinationName}</strong> now. Open that business and press “Sign in again” there: until then nothing comes in and nothing goes out.</p> : <div className="nds-account-profile-form">
      <p>The account leaves <strong>{source.name}</strong> and goes to another business that you own.</p>
      <Field label="To which business"><Button disabled={busy} aria-haspopup="dialog" aria-label={`To which business: ${destination?.name ?? 'Choose a business'}`} onClick={() => setChoosing(true)}>{destination?.name ?? 'Choose a business'}</Button></Field>
      <p>You sign in there once more. Products, stock, old orders and the history stay in {source.name}: they do not move with the account.</p>
      {loading && <p role="status">Nexus looks if the account can move…</p>}
      {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
      {review && !review.eligible && <Banner tone="warning" title="This account cannot move yet"><ul>{review.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul></Banner>}
      {review?.eligible && <Banner tone="info" title={`It can move to ${review.destinationName}`}>Nothing hangs on it here: no sign-in, no listing, no order. Nexus looks once more when you press.</Banner>}
    </div>}
  </Modal>{choosing && <BusinessProfilePicker title="To which business" value={destination?.id} permission="owner" excludeId={source.id} onClose={() => setChoosing(false)} onSelect={profile => { setReview(null); setDestination(profile); setChoosing(false) }} />}</>
}
