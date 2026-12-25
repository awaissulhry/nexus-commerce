'use client'

/**
 * The markets of one account, with their last good times. An Amazon market has a switch: off means that Nexus does not read its
 * orders, returns and money. A window says first what stops, with the true numbers; the message after it has Undo.
 */
import { useEffect, useState } from 'react'
import { Power } from 'lucide-react'
import { Banner, KeyValue, Modal, SummaryTable, useNarrow } from '@/design-system/components'
import { Button, Skeleton, Toggle } from '@/design-system/primitives'
import { listingsMarketHref } from '@/app/listings/_readiness/readinessScope'
import Link from '@/lib/workspaces/Link'
import { get, send } from '../_lib/api'
import type { ConnectionView, DeskAccount, MarketLook } from '../_lib/types'
import { agoWords, clock, count, dayWords } from '../_lib/words'
import { marketStops, sinceWords } from './marketWords'
import s from './connection.module.css'

type Done = (words: string, back?: () => Promise<string | null>) => void
const flip = async (market: string, on: boolean) => (await send('POST', `/channel-desk/markets/${market}`, { on })).error

function MarketWindow({ market, onClose, onChanged, onDone }: { market: string; onClose: () => void; onChanged: () => void; onDone: Done }) {
  const [look, setLook] = useState<MarketLook | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let mine = true
    void get<MarketLook>(`/channel-desk/markets/${market}`).then(({ data, error: no }) => { if (mine) { setLook(data); setError(no) } })
    return () => { mine = false }
  }, [market])
  const to = !look?.on
  const go = async () => {
    setBusy(true); setError(null)
    const no = await flip(market, to)
    setBusy(false)
    if (no) { setError(no); return }
    onChanged(); onClose()
    onDone(to ? `${look!.name} is on. ${sinceWords(look!)} come in with the next reading, in about 15 minutes.` : `${look!.name} is off. Its orders, returns and money are not read.`, async () => { const back = await flip(market, !to); onChanged(); return back })
  }
  const words = look && marketStops(look)
  return (
    <Modal open onClose={onClose} size="md" busy={busy} title={!look ? 'One moment…' : to ? `Switch ${look.name} on?` : `Switch ${look.name} off?`} subtitle={!look ? undefined : to ? 'This is what comes back.' : 'This is what stops.'}
      footer={<><Button onClick={onClose}>{look && !to ? 'Leave it on' : 'Cancel'}</Button><Button variant={look && !to ? 'danger' : 'primary'} heldReason={busy ? 'One moment…' : look ? look.held : 'Nexus counts first what stops'} onClick={() => void go()}><Power size={14} aria-hidden /> {to ? 'Switch it on' : 'Switch it off'}</Button></>}>
      <div className={s.ask}>
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        {!look && !error && <Skeleton height={150} />}
        {words?.warning && <Banner tone="warning" title={words.warning.title}>{words.warning.text}</Banner>}
        {look?.held && <Banner tone="info" title="It cannot go off now">{look.held}</Banner>}
        {words && <KeyValue columns={1} items={words.lines.map(([label, value]) => ({ label, value }))} />}
      </div>
    </Modal>
  )
}

export function MarketsCard({ account, markets, held, onChanged, onDone }: { account: DeskAccount; markets: ConnectionView['markets']; held: string | null; onChanged: () => void; onDone: Done }) {
  const [open, setOpen] = useState<string | null>(null)
  const now = new Date()
  // Only Amazon has markets that can go off one by one; for the others a tick would say something that is not true.
  const switches = markets.some((m) => m.on !== null)
  const narrow = useNarrow()
  const orderWords = (at: string) => `${dayWords(new Date(at), now)} ${clock(new Date(at))}`
  const readSwitch = (m: ConnectionView['markets'][number]) => (m.on === null ? '' : <span key="u" className={s.locked} title={held ?? undefined}><Toggle checked={m.on} disabled={!!held} onChange={() => setOpen(m.market)} aria-label={`Read ${m.name}`} /> {m.on ? 'On' : 'Off'}</span>)
  return (
    <section className={`${s.card} ${s.wide}`} aria-label="Markets">
      <header><h3>Markets</h3><span className={s.muted}>Times are the last good ones</span></header>
      {markets.length === 0 ? <p className={s.quiet}>No live listing and no order on this account yet.</p> : (
        narrow ? <ul className={s.marketList}>{markets.map((m) => (
          <li key={m.market}>
            <Link className={s.more} href={listingsMarketHref(account.channel, m.market)}>{m.name}</Link>
            {readSwitch(m) || <span />}
            <small>{[`${count(m.live)} live`, m.wrong ? `${count(m.wrong)} with a fault` : null, `sent ${m.sentAt ? agoWords(new Date(m.sentAt), now) : 'not known'}`, `last order ${m.orderAt ? orderWords(m.orderAt) : 'not known'}`].filter(Boolean).join(' · ')}</small>
          </li>
        ))}</ul> :
        <SummaryTable stackOnPhone label="Markets" density="compact" columns={['Market', 'Live listings', 'With a fault', 'Stock and prices sent', 'Last order in', ...(switches ? ['Nexus reads it'] : [])]} rows={markets.map((m) => ({ id: m.market, cells: [
          <Link key="m" className={s.more} href={listingsMarketHref(account.channel, m.market)}>{m.name}</Link>, count(m.live), m.wrong ? <Link key="w" className={s.more} href={listingsMarketHref(account.channel, m.market)}>{count(m.wrong)}</Link> : '0', m.sentAt ? agoWords(new Date(m.sentAt), now) : 'Not known', m.orderAt ? orderWords(m.orderAt) : 'Not known',
          ...(switches ? [readSwitch(m)] : []),
        ] }))} />
      )}
      {switches && <p className={s.note}>Off means: Nexus does not read the orders, returns and money of this market. You see first what stops.</p>}
      {open && <MarketWindow market={open} onClose={() => setOpen(null)} onChanged={onChanged} onDone={onDone} />}
    </section>
  )
}
