'use client'

/**
 * What the person who must say yes opens from their mail: the order, "Yes, order it", "No". No sign-in. After the yes the
 * order goes to the supplier by itself when that was asked; the page says whether it did.
 */
import { useState } from 'react'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/components.css'
import { CalendarDays, Check, CircleCheck, CircleX, Clock, Factory, MapPin, RotateCw, Unlink, X } from 'lucide-react'
import { Banner, useNarrow } from '@/design-system/components'
import { PortalActionBar } from '@/design-system/patterns/PortalActionBar'
import { Button, Spinner, Textarea } from '@/design-system/primitives'
import { centsWords } from '../../../fulfillment/_lib/money'
import { daysFromToday } from '../../../fulfillment/replenishment/_buying/buyingWords'
import { PublicEnd, PublicLine, PublicSheet } from '../../_public/PublicOrder'
import type { ApproverOrderBody } from '../../_public/publicTypes'
import { dayWords, WORDS } from '../../_public/publicWords'
import { usePublicLink } from '../../_public/usePublicLink'
import s from '../../_public/publicOrder.module.css'

/** What happened after the yes, in the server's own words ("PO-1 is sent", "Not mailed: sending is off"). */
const sentWords = (body: Record<string, unknown>) => { const sent = body.sent as { title?: unknown } | null | undefined; return typeof sent?.title === 'string' ? sent.title : null }

export default function PoApproveClient({ token }: { token: string }) {
  const narrow = useNarrow()
  const link = usePublicLink<ApproverOrderBody>('approve', token)
  const o = link.body
  const [saysNo, setSaysNo] = useState(false)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)

  if (!o) {
    return (
      <PublicSheet company={null}>
        {link.fail
          ? <PublicEnd icon={<Unlink size={40} className={s.warn} aria-hidden />} title={link.fail === 'unknown' ? 'This link does not work any more' : 'The order did not load'} words={link.fail === 'unknown' ? 'The order was changed, or a newer mail was sent. Open the newest mail, or Purchase orders in Nexus.' : 'Check your internet and try again.'}>
              {link.fail === 'load' && <Button size="lg" touch onClick={() => void link.load()}><RotateCw size={16} aria-hidden /> Try again</Button>}
            </PublicEnd>
          : <div className={s.reading}><Spinner /></div>}
      </PublicSheet>
    )
  }
  const press = async (what: 'approve' | 'decline') => {
    const a = await link.send(what, what === 'decline' ? { reason: note.trim() || null } : undefined)
    if (a.code === 'BUSY') return
    // The page says by itself that the order was answered or changed; everything else is said in words.
    const why = typeof a.body.error === 'string' && a.code !== 'FAILED' ? a.body.error : 'Your answer did not arrive. Please press again.'
    setProblem(a.ok || a.code === 'ANSWERED' || a.code === 'LINK_ENDED' ? null : why)
    if (a.ok) { setSaysNo(false); setSent(sentWords(a.body)) }
  }
  const over = !!o.expectedDeliveryDate && daysFromToday(o.expectedDeliveryDate) < 0
  const total = o.totalCents === null ? 'total not known' : centsWords(o.totalCents, o.currencyCode)
  /** Why nobody can say yes now: it stands on the page too, a phone has no hover. */
  const stop = o.state !== 'ask' ? null : o.totalCents === null ? 'A line has no price yet. Ask the person who made the order.' : over ? 'The day in this order is over. Ask the person who made it to set a new one.' : null
  const yes = <Button variant="primary" size="lg" touch className={narrow ? s.barYes : s.big} heldReason={link.busy ? 'Working…' : stop} onClick={() => void press('approve')}>{link.busy === 'approve' ? <Spinner size={16} /> : <Check size={16} aria-hidden />} Yes, order it · {total}</Button>
  const no = <Button size={narrow ? undefined : 'lg'} touch onClick={() => setSaysNo(true)}><X size={16} aria-hidden /> No</Button>
  const place = o.deliverTo
  return (
    <PublicSheet company={o.company}>
      <div className={s.title}><div><p className={s.kicker}>{o.state === 'ask' ? 'This order waits for your yes' : 'Purchase order'}</p><h1>{o.poNumber}</h1>{o.state === 'ask' && <p className={s.sub}>{o.goesOutAfter ? 'After your yes it goes to the supplier by itself.' : 'After your yes a person sends it to the supplier.'}</p>}</div></div>
      {problem && !(narrow && o.state === 'ask' && !saysNo) && <Banner variant="danger" title={problem} />}
      {stop && !narrow && <Banner variant="warning" title={stop} />}
      {saysNo && (
        <section className={s.panel} aria-label="Why not?">
          <h2>Why not?</h2>
          <Textarea rows={2} className={s.reasonNote} aria-label="Why not" placeholder="Too many pieces, wait for next month, … (you can leave this empty)" maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className={s.actions}>
            <Button variant="danger" size="lg" touch className={s.big} heldReason={link.busy ? 'Working…' : null} onClick={() => void press('decline')}>{link.busy && <Spinner size={16} />}Send: no</Button>
            <Button size="lg" touch onClick={() => setSaysNo(false)}>Back</Button>
          </div>
        </section>
      )}
      {o.state === 'approved' && <PublicEnd icon={<CircleCheck size={40} className={s.good} aria-hidden />} title="You said yes" words={sent ?? 'The order can go to the supplier. You can close this page.'} />}
      {o.state === 'declined' && <PublicEnd icon={<CircleX size={40} className={s.bad} aria-hidden />} title="You said no" words="The order is a draft again, and your reason stands on it." />}
      {o.state === 'closed' && <PublicEnd icon={<CircleX size={40} className={s.warn} aria-hidden />} title="There is nothing to approve" words="This order was cancelled or changed in the meantime." />}
      {o.state === 'expired' && <PublicEnd icon={<Clock size={40} className={s.warn} aria-hidden />} title="This link is too old" words="Open Purchase orders in Nexus, or ask the person who sent you the mail to ask again." />}
      <dl className={s.facts}>
        <div><dt><Factory size={14} aria-hidden /> Supplier</dt><dd>{o.supplier?.name ?? 'Not set'}{o.supplier?.email && <span className={s.address}>{o.supplier.email}</span>}</dd></div>
        <div><dt><CalendarDays size={14} aria-hidden /> We need it by</dt><dd>{o.expectedDeliveryDate ? dayWords(o.expectedDeliveryDate, 'en') : 'Not set'}</dd></div>
        <div><dt><MapPin size={14} aria-hidden /> Send it to</dt><dd>{place?.city ?? place?.lines[0] ?? 'Not set'}{place?.city && place.lines.length > 0 && <span className={s.address}>{place.lines.join(', ')}</span>}</dd></div>
      </dl>
      {o.groups.map((g) => <PublicLine key={g.key} group={g} currency={o.currencyCode} words={{ ...WORDS.en, yourNumber: 'Their number' }} lang="en" />)}
      <p className={s.total}><span>Total · {o.pieces.toLocaleString('en-GB')} {o.pieces === 1 ? 'piece' : 'pieces'}</span><b>{total}</b></p>
      {o.notes && <p className={s.note}><b>Note to the supplier:</b> {o.notes}</p>}
      {o.state === 'ask' && !saysNo && (narrow ? <PortalActionBar aboveBottomBar={false} className={s.bar} label="Your answer" note={problem ? <span role="alert" className={s.barProblem}>{problem}</span> : stop ?? undefined} secondary={<>{no}{yes}</>} /> : <div className={s.actions}>{yes}{no}</div>)}
    </PublicSheet>
  )
}
