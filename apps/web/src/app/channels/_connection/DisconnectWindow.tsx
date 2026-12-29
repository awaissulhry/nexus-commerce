'use client'

/** "Disconnect eBay · Main shop?" — what stops, with the true numbers, before anything happens. No product, order or history is deleted. */
import { useEffect, useState } from 'react'
import { ExternalLink, Unplug } from 'lucide-react'
import { Banner, KeyValue, Modal } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { get, send } from '../_lib/api'
import type { DeskAccount } from '../_lib/types'
import { accountTitle, leftAtChannel, plural, type RevokeHint } from '../_lib/words'
import { listingsStop, radiusOf, type Radius, type RadiusAnswer } from './disconnectWords'
import s from '../_parts/windows.module.css'

interface Gone { revokedAtChannel: boolean; revokeHint: RevokeHint | null }

/** `live`: the listings that are on sale there, the same number as on the card. */
export function DisconnectWindow({ open, account, live, waiting, onClose, onDone }: { open: boolean; account: DeskAccount; live: number | null; waiting: number | null; onClose: () => void; onDone: (words: string) => void }) {
  const [radius, setRadius] = useState<Radius | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState<ReturnType<typeof leftAtChannel>>(null)
  useEffect(() => {
    if (!open) return
    let mine = true
    setRadius(null); setError(null); setLeft(null)
    void get<RadiusAnswer>(`/accounts/${account.id}/blast-radius`).then(({ data, error: no }) => { if (mine) { const counts = radiusOf(data); setRadius(counts); setError(no ?? (counts ? null : 'Nexus could not count what stops. You can still disconnect: buyers go on buying what is on sale there.')) } })
    return () => { mine = false }
  }, [open, account.id])
  const go = async () => {
    setBusy(true)
    const { data, error: no } = await send<Gone>('POST', `/accounts/${account.id}/disconnect`)
    setBusy(false)
    if (!data) { setError(no); return }
    const rest = leftAtChannel(data, account.channelName)
    // The window stays open while a step is left at the channel: a small message is gone before a person has read the way.
    if (rest) setLeft(rest)
    else finish()
  }
  const finish = () => { onDone(`${accountTitle(account)} is disconnected.`); onClose() }
  const name = account.channelName
  if (left) return (
    <Modal open={open} onClose={finish} size="md" title={`${accountTitle(account)} is disconnected`}
      footer={<><Button variant={left.link ? 'secondary' : 'primary'} onClick={finish}>Close</Button>{left.link && <Button asChild variant="primary"><a href={left.link.href} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} aria-hidden /> {left.link.words}</a></Button>}</>}>
      <Banner tone="warning" title={left.title}>{left.text}</Banner>
    </Modal>
  )
  return (
    <Modal open={open} onClose={onClose} size="md" busy={busy} title={`Disconnect ${accountTitle(account)}?`} subtitle="This is what stops."
      footer={<><Button onClick={onClose}>Keep it connected</Button><Button variant="danger" heldReason={busy ? 'Disconnecting…' : radius || error ? null : 'Nexus counts first what stops'} onClick={() => void go()}><Unplug size={14} aria-hidden /> Disconnect</Button></>}>
      <div className={s.again}>
      {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
      {account.channel === 'SHOPIFY' && <Banner tone="warning" title="The orders of this shop stop">Did only the sign-in end? Then keep it connected and press “Sign in again” on the page of the shop: its orders go on.</Banner>}
      {!radius && !error && <Skeleton height={150} />}
      {radius && <KeyValue columns={1} items={[
        { label: 'Listings', value: listingsStop(radius, live, name) },
        { label: 'Orders', value: `New orders do not come in. ${radius.orders ? `${plural(radius.orders, 'old order')} ${radius.orders === 1 ? 'stays' : 'stay'} in Nexus.` : ''}` },
        { label: 'Waiting changes', value: waiting === null ? 'Not known.' : waiting ? `${plural(waiting, 'change')} ${waiting === 1 ? 'is' : 'are'} not sent.` : 'None.' },
        ...(radius.campaigns ? [{ label: 'Campaigns', value: `${plural(radius.campaigns, 'campaign')} ${radius.campaigns === 1 ? 'goes' : 'go'} on at ${name}. Nexus does not read or change ${radius.campaigns === 1 ? 'it' : 'them'}.` }] : []),
        { label: 'What stays', value: 'Products, old orders and all history stay in Nexus.' },
        { label: 'Back again', value: account.channel === 'SHOPIFY' ? 'You can connect the shop again at any time. Its orders stay off until you say from which day Nexus reads them.' : 'Sign in again at any time. Everything goes on.' },
      ]} />}
      </div>
    </Modal>
  )
}
