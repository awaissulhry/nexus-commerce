'use client'

/** "Send 12 changes again?" — the one question before failed changes go out: how many, where, and what stays behind and why. */
import { useEffect, useState } from 'react'
import { Send } from 'lucide-react'
import { Banner, KeyValue, Modal, Thumbnail } from '@/design-system/components'
import { ChangeValue, GridDensityProvider } from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import { send } from '../_lib/api'
import type { LeftOutReason, SendAgainLook } from '../_lib/types'
import { changeLine, dayWords, plural } from '../_lib/words'
import s from './windows.module.css'

export type SendAgainAsk = { ids: string[] } | { filter: Record<string, unknown> }
const WHY: Record<LeftOutReason, (n: number) => string> = {
  newer: (n) => `${plural(n, 'change')} ${n === 1 ? 'was' : 'were'} replaced by a newer value`,
  old: (n) => `${plural(n, 'change')} ${n === 1 ? 'is' : 'are'} older than 7 days`,
  held: (n) => `${plural(n, 'price')} ${n === 1 ? 'waits' : 'wait'} until the listing sells again`,
  removal: (n) => `${plural(n, 'end of a listing', 'ends of listings')} can only go alone`,
  not_failed: (n) => `${plural(n, 'change')} did not fail`,
}

export function SendAgainWindow({ ask, onClose, onDone }: { ask: SendAgainAsk | null; onClose: () => void; onDone: (words: string) => void }) {
  const [look, setLook] = useState<SendAgainLook | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The no to the press: it stands in the open window, a small message is gone before a person has read why. */
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!ask) return
    let mine = true
    setLook(null); setError(null); setRefused(null)
    void send<SendAgainLook>('POST', '/channel-desk/send-again/look', ask).then(({ data, error: no }) => { if (!mine) return; setLook(data); setError(no) })
    return () => { mine = false }
  }, [ask])
  const go = async () => {
    if (!ask || !look) return
    setBusy(true); setRefused(null)
    const { data, error: no } = await send<{ count: number }>('POST', '/outbound-queue/bulk-retry', { ...ask, askedAt: look.askedAt })
    setBusy(false)
    if (!data) { setRefused(no); return }
    onDone(`${plural(data.count, 'change')} ${data.count === 1 ? 'goes' : 'go'} to ${look.goesTo.join(' and ') || 'the channel'} now.`)
    onClose()
  }
  const n = look?.count ?? 0
  const left = look ? (Object.entries(look.leftOut) as Array<[LeftOutReason, number]>).filter(([, k]) => k > 0) : []
  const facts = look ? [
    ...(look.kinds.stock ? [{ label: 'Stock', value: plural(look.kinds.stock, 'change') }] : []), ...(look.kinds.price ? [{ label: 'Prices', value: plural(look.kinds.price, 'change') }] : []),
    ...(look.kinds.other ? [{ label: 'Texts and data', value: plural(look.kinds.other, 'change') }] : []), { label: 'Goes to', value: look.goesTo.join(', ') || 'Not known' },
  ] : []
  const now = new Date()
  return (
    <Modal open={!!ask} onClose={onClose} size="md" busy={busy} title={look ? (n === 0 ? 'Nothing can go again' : `Send ${plural(n, 'change')} again?`) : 'Send again?'}
      subtitle={n > 0 ? 'Buyers see the new values in a few minutes.' : undefined}
      footer={<>
        <Button onClick={onClose}>{n === 0 && look ? 'Close' : 'Cancel'}</Button>
        {(!look || n > 0) && <Button variant="primary" heldReason={busy ? 'Sending…' : look ? null : 'Nexus counts them first'} onClick={() => void go()}><Send size={14} aria-hidden /> Send {n || ''} again</Button>}
      </>}>
      <div className={s.again}>
        {error && <Banner tone="danger" title="This could not be counted">{error}</Banner>}
        {refused && <Banner tone="danger" title="This did not work">{refused}</Banner>}
        {!look && !error && <Skeleton height={120} />}
        {look && n > 0 && <KeyValue columns={3} items={facts} />}
        {look && n > 0 && look.kinds.stock > 0 && <p>Nexus reads each stock number again before it sends. No old number goes out.</p>}
        {look?.more && <Banner tone="info" title="There are more">This press takes the newest 2,000. Press again for the others.</Banner>}
        {left.length > 0 && <Banner tone="info" title={`${plural(left.reduce((sum, [, k]) => sum + k, 0), 'change')} left out`}>{left.map(([why, k]) => WHY[why](k)).join('. ')}.</Banner>}
        {look && look.left.length > 0 && (
          <GridDensityProvider value="compact"><ul className={s.left}>
            {look.left.map((r) => <li key={r.id}><Thumbnail src={r.photo} alt="" /><span>{r.name}</span><ChangeValue changes={[changeLine(r)]} /><small>{dayWords(new Date(r.at), now)}</small></li>)}
          </ul></GridDensityProvider>
        )}
      </div>
    </Modal>
  )
}
