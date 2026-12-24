'use client'

/** "Disconnect eBay · Main shop?" — what stops, with the true numbers, before anything happens. No product, order or history is deleted. */
import { useEffect, useState } from 'react'
import { Unplug } from 'lucide-react'
import { Banner, KeyValue, Modal } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { get, send } from '../_lib/api'
import type { DeskAccount } from '../_lib/types'
import { accountTitle, plural } from '../_lib/words'

interface Radius { listings: number; variantListings: number; memberships: number; orders: number; policies: number; campaigns: number }
interface Gone { revokedAtChannel: boolean; revokeHint: { url?: string; text?: string; label?: string } | string | null }

export function DisconnectWindow({ open, account, waiting, onClose, onDone }: { open: boolean; account: DeskAccount; waiting: number | null; onClose: () => void; onDone: (words: string) => void }) {
  const [radius, setRadius] = useState<Radius | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    let mine = true
    setRadius(null); setError(null)
    void get<Radius>(`/accounts/${account.id}/blast-radius`).then(({ data, error: no }) => { if (mine) { setRadius(data); setError(no) } })
    return () => { mine = false }
  }, [open, account.id])
  const go = async () => {
    setBusy(true)
    const { data, error: no } = await send<Gone>('POST', `/accounts/${account.id}/disconnect`)
    setBusy(false)
    if (!data) { setError(no); return }
    onDone(`${accountTitle(account)} is disconnected.${data.revokedAtChannel ? '' : ` ${account.channelName} may still list Nexus as allowed: take it away there too.`}`)
    onClose()
  }
  const name = account.channelName
  return (
    <Modal open={open} onClose={onClose} size="md" busy={busy} title={`Disconnect ${accountTitle(account)}?`} subtitle="This is what stops."
      footer={<><Button onClick={onClose}>Keep it connected</Button><Button variant="danger" heldReason={busy ? 'Disconnecting…' : radius || error ? null : 'Nexus counts first what stops'} onClick={() => void go()}><Unplug size={14} aria-hidden /> Disconnect</Button></>}>
      {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
      {!radius && !error && <Skeleton height={150} />}
      {radius && <KeyValue columns={1} items={[
        { label: 'Listings', value: radius.listings ? `${plural(radius.listings, 'listing')} ${radius.listings === 1 ? 'stays' : 'stay'} online on ${name}, but ${radius.listings === 1 ? 'gets' : 'get'} no new stock and prices. You can sell too much.` : 'No listing stands on this account.' },
        { label: 'Orders', value: `New orders do not come in. ${radius.orders ? `${plural(radius.orders, 'old order')} ${radius.orders === 1 ? 'stays' : 'stay'} in Nexus.` : ''}` },
        { label: 'Waiting changes', value: waiting === null ? 'Not known.' : waiting ? `${plural(waiting, 'change')} ${waiting === 1 ? 'is' : 'are'} not sent.` : 'None.' },
        ...(radius.campaigns ? [{ label: 'Campaigns', value: `${plural(radius.campaigns, 'campaign')} ${radius.campaigns === 1 ? 'goes' : 'go'} on at ${name}. Nexus does not read or change ${radius.campaigns === 1 ? 'it' : 'them'}.` }] : []),
        { label: 'What stays', value: 'Products, old orders and all history stay in Nexus.' },
        { label: 'Back again', value: 'Sign in again at any time. Everything goes on.' },
      ]} />}
    </Modal>
  )
}
