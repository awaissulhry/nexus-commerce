'use client'

/**
 * Outbound › Removals — one removal (`?removal=<id>`): what was asked and what became of it per SKU, and its parcels. A parcel
 * that comes back can be expected in Inbound with one press: a draft with its pieces, no stock; somebody receives it there.
 * Everything comes from the row the list read.
 */
import { useEffect, useRef } from 'react'
import { ExternalLink, PackagePlus } from 'lucide-react'
import { Card, KeyValue, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { centsWords } from '../../../_lib/money'
import { windowHref } from '../../../_area/window/windowParam'
import { inboundHref } from '../../../inbound/_lib/inboundRoutes'
import { SHIPMENT_WINDOW } from '../../../inbound/_lib/inboundParams'
import { SELLER_CENTRAL, TYPE_WORDS, askedWords, parcelSkus, parcelWords, readWordsOf, receivedWords, statusTone, trackingHref, type Removal, type RemovalParcel } from './removalsModel'
import s from './removals.module.css'

const PRESS = 'Expect it in Inbound'
const BUSY = 'Making it…'
export const arrivalHref = (id: string) => windowHref(SHIPMENT_WINDOW, inboundHref('arrivals'), id)

export interface RemovalWindowProps {
  removal: Removal | null
  open: boolean
  loading: boolean
  nav?: DetailNav
  onClose: () => void
  /** The parcel whose press runs now. */
  busy: string | null
  onExpect: (parcel: RemovalParcel) => void
  /** What the last press said: beside the buttons at the foot, so nothing in the window moves. */
  notice: { bad: boolean; words: string } | null
  returnFocusTo: () => HTMLElement | null
}

export function LinesPart({ removal }: { removal: Removal }) {
  return (
    <SummaryTable
      label="Pieces per SKU"
      columns={['SKU', 'Asked', 'Shipped', 'Disposed', 'Cancelled', 'Amazon works on']}
      align={[undefined, 'right', 'right', 'right', 'right', 'right']}
      widths={['34%']}
      stackOnPhone
      rows={removal.lines.map((l) => ({
        id: l.sku,
        cells: [
          <span key="sku" className={s.skuCell}><span className="nds-cell-sku">{l.sku}</span>{(l.name || l.unsellable > 0) && <span className={s.muted}>{[l.name, l.variant, l.unsellable ? `${l.unsellable} of them not sellable` : null].filter(Boolean).join(' · ')}</span>}</span>,
          l.asked, l.shipped, l.disposed, l.cancelled, l.inProcess,
        ],
      }))}
    />
  )
}

export function ParcelPart({ parcel, busy, onExpect }: { parcel: RemovalParcel; busy: string | null; onExpect: (p: RemovalParcel) => void }) {
  const href = trackingHref(parcel)
  const number = parcel.tracking ?? 'No number yet'
  // The press became a link: the focus goes with it, it never falls out of the window.
  const end = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  if (busy === parcel.id) pressed.current = true
  const there = !!parcel.arrival
  useEffect(() => {
    if (!pressed.current || !there) return
    pressed.current = false
    end.current?.querySelector('a')?.focus()
  }, [there])
  return (
    <li className={s.parcel}>
      <div className={s.parcelText}>
        <span className={s.parcelHead}><b>{parcel.carrier ?? 'Carrier not named'}</b> {href ? <a className="nds-cell-title-link" href={href} target="_blank" rel="noreferrer noopener">{number}</a> : <span className="nds-cell-sku">{number}</span>}</span>
        <span className={s.muted}>{parcelWords(parcel)}</span>
        <span className={s.muted}>{parcelSkus(parcel)}</span>
      </div>
      <div ref={end} className={s.parcelEnd}>
        {parcel.arrival
          ? <><span className={s.muted}>{parcel.arrival.received} of {parcel.arrival.expected} received</span><Button size="sm" asChild><Link href={arrivalHref(parcel.arrival.id)}>Open in Inbound</Link></Button></>
          : <Button size="sm" onClick={() => onExpect(parcel)} heldReason={busy ? BUSY : parcel.pieces ? null : 'Amazon names no pieces for this parcel yet'}><PackagePlus size={13} aria-hidden /> <SteadyWords now={busy === parcel.id ? BUSY : PRESS} all={[PRESS, BUSY]} /></Button>}
      </div>
    </li>
  )
}

export function RemovalBody({ removal, busy, onExpect }: { removal: Removal; busy: string | null; onExpect: (p: RemovalParcel) => void }) {
  const back = removal.type === 'RETURN'
  return (
    <div className={s.windowBody}>
      <KeyValue
        columns={3}
        items={[
          { label: 'What', value: TYPE_WORDS[removal.type] },
          { label: 'Asked for on', value: askedWords(removal) },
          ...(back ? [{ label: 'Received by us', value: receivedWords(removal) }] : []),
          ...(removal.account ? [{ label: 'Amazon account', value: removal.account }] : []),
          ...(removal.fee !== undefined ? [{ label: 'Fee', value: removal.fee ? centsWords(removal.fee.cents, removal.fee.currency) : 'Amazon named none' }] : []),
          { label: 'Last in Amazon’s list', value: readWordsOf(removal) },
        ]}
      />
      <LinesPart removal={removal} />
      {back && (
        <Card header="Parcels" description="Pieces that come back are stock only when somebody receives them in Inbound.">
          {removal.parcels.length
            ? <ul className={s.parcels}>{removal.parcels.map((p) => <ParcelPart key={p.id} parcel={p} busy={busy} onExpect={onExpect} />)}</ul>
            : <p className={s.muted}>Amazon has shipped no parcel yet.</p>}
        </Card>
      )}
    </div>
  )
}

export function RemovalWindow({ removal, open, loading, nav, onClose, busy, onExpect, notice, returnFocusTo }: RemovalWindowProps) {
  return (
    <DetailModal
      open={open}
      onClose={onClose}
      title={removal ? `Removal ${removal.orderId}` : 'Removal'}
      subtitle="As Amazon lists it. It is changed in Seller Central."
      meta={removal ? <Tag tone={statusTone(removal.status)}>{removal.statusWords}</Tag> : undefined}
      nav={nav}
      loading={loading}
      error={!removal && !loading ? 'This removal is not in the list on the page. Look in the other tab, or clear the filters.' : undefined}
      returnFocusTo={returnFocusTo}
      footer={<><Button onClick={onClose}>Close</Button><span className={`${s.said} ${notice?.bad ? s.todo : ''}`} role="status">{notice?.words}</span><Button asChild><a href={SELLER_CENTRAL} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} aria-hidden /> Seller Central</a></Button></>}
    >
      {removal && <RemovalBody removal={removal} busy={busy} onExpect={onExpect} />}
    </DetailModal>
  )
}
