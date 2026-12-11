'use client'

/**
 * End of day › step 2, Pickups today (board O34EndOfDay): today's pickups of every carrier, one row each —
 *
 *   <carrier> · <days or today> <window>                                  [status]  [Cancel]
 *   Recurring · IT-MAIN · <last dispatch, or "recorded in Nexus only">
 *
 * Book a pickup opens the carriers' Book a pickup form in a modal (`_ui/BookPickupModal`, a Sendcloud pickup, keyed).
 * Cancel (one-time pickups only) asks first, in the carrier window's words, then POST …/pickups/:id/cancel with an
 * Idempotency-Key (`sendKeyed`, one key per pickup and kind, the same key names as the carrier window); when Sendcloud
 * refuses and the API offers it, a second confirm "Cancel in Nexus only". Reads and writes need Manage carriers.
 */
import { useRef, useState } from 'react'
import { Calendar } from 'lucide-react'
import { Banner, Card, EmptyState, Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { commandKeyFor, type CommandKey } from '@/lib/command-key'
import { BookPickupModal } from '../../_ui/BookPickupModal'
import { sendKeyed } from '../../carriers/_carriers/BookPickupForm'
import type { BookNotice } from '../../carriers/_carriers/pickupForm'
import {
  NEXUS_ONLY_WORDS, cancelKeepsKey, cancelNotice, cancelOutcome, cancelWords, isOpenPickup, type CancelAnswer, type PickupNotice,
} from '../../carriers/_carriers/pickupsMetricsModel'
import { cancelPath, type PickupsByCarrier, type Read } from './endOfDayApi'
import { PICKUPS_NOTE, STEP_WORDS, carrierName, type TodayPickup } from './endOfDayModel'
import { StepTitle } from './StepTitle'
import s from './endOfDay.module.css'

/** Drop a key whose command a real answer or a re-read settled: the next press is a new command. */
function dropKey(slot: CommandKey) {
  const key = slot.pending
  if (key) slot.settle(key, 200, null)
}
const cancelKey = (id: string, nexusOnly: boolean) => commandKeyFor(`carrier-pickup-cancel${nexusOnly ? '-nexus-only' : ''}:${id}`)

export interface PickupsCardProps {
  read: Read<PickupsByCarrier> | null
  rows: TodayPickup[]
  /** No Manage carriers: the reason (reads and writes are held). */
  permission: string | null
  /** Why Book a pickup is held (Sendcloud not connected, still reading); null = it may be pressed. */
  bookHeld: string | null
  reload: () => Promise<Read<PickupsByCarrier> | null>
}

export function PickupsCard({ read, rows, permission, bookHeld, reload }: PickupsCardProps) {
  const [notice, setNotice] = useState<PickupNotice | BookNotice | null>(null)
  const [book, setBook] = useState(false)
  const [cancel, setCancel] = useState<TodayPickup | null>(null)
  const [nexusOnly, setNexusOnly] = useState<{ row: TodayPickup; error: string } | null>(null)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  // A second press before React re-renders the held button still sends one request.
  const inFlight = useRef(false)

  const postCancel = async (row: TodayPickup, onlyNexus: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    setCancellingId(row.id)
    setNotice(null)
    const slot = cancelKey(row.id, onlyNexus)
    const then = 'Look at the pickup after the reload before you press Cancel again.'
    const unknown = async (description: string) => {
      setNotice({ tone: 'danger', title: 'Outcome unknown', description })
      const next = await reload()
      const fresh = next?.data?.pickups[row.carrierCode]?.data?.find((p) => p.id === row.id)
      // The re-read shows it is no longer booked: done, the next press is a new command.
      if (fresh && !isOpenPickup(fresh)) dropKey(slot)
      setCancel(null)
      setNexusOnly(null)
    }
    try {
      const sent = await sendKeyed<CancelAnswer>(slot, cancelPath(row.carrierCode, row.id), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(onlyNexus ? { nexusOnly: true } : {}),
      }, (status, body) => cancelKeepsKey(cancelOutcome(status, body, onlyNexus)))
      const outcome = cancelOutcome(sent.status, sent.body, onlyNexus)
      if (outcome === 'offer-nexus-only') {
        setNexusOnly({ row, error: sent.body?.error ?? 'Sendcloud refused the cancel.' })
        await reload()
        return
      }
      if (outcome === 'unknown') {
        await unknown(`${sent.body?.error ?? `Nexus answered ${sent.status}.`} ${then}`)
        return
      }
      setNotice(outcome === 'reused'
        ? { tone: 'warning', title: 'Cancel: this press was not sent again', description: 'An earlier cancel of this pickup already reached Nexus. Look at the pickup before you press it again.' }
        : cancelNotice(sent.ok, sent.body, onlyNexus))
      setCancel(null)
      setNexusOnly(null)
      await reload()
    } catch (e) {
      await unknown(`${e instanceof Error ? e.message : 'No answer.'} ${then}`)
    } finally {
      inFlight.current = false
      setCancellingId(null)
    }
  }

  const words = cancel ? cancelWords(cancel) : null
  const failedCarriers = read?.data ? Object.entries(read.data.pickups).filter(([, r]) => r.error) : []

  let list
  if (permission) list = <p className={s.muted}>{permission}</p>
  else if (read?.error) {
    list = <Banner tone="danger" title="The pickups could not be read" action={<Button size="sm" onClick={() => void reload()}>Try again</Button>}>{read.error}</Banner>
  } else if (!read?.data) list = <p className={s.muted}>Reading the pickups…</p>
  else if (rows.length === 0 && failedCarriers.length === 0) {
    list = <EmptyState title="No pickup today" description="No carrier is booked to collect today. Book one, or set a recurring pickup in Settings, Carriers." />
  } else {
    list = (
      <ul className={s.pickups} aria-label="Pickups today">
        {rows.map((p) => (
          <li key={p.id} className={s.pickup}>
            <div className={s.pickupMain}>
              <span className={s.pickupTitle}>{p.title}</span>
              <span className={s.muted}>{p.detail}</span>
              {p.error && <span className={s.danger}>{p.error}</span>}
            </div>
            <span className={s.pickupSide}>
              <Tag tone={p.status.tone}>{p.status.label}</Tag>
              {p.canCancel && (
                <Button size="sm" variant="quiet" aria-label={`Cancel the pickup ${p.title}`} onClick={() => setCancel(p)}
                  heldReason={cancellingId === p.id ? 'Cancelling…' : null}>Cancel</Button>
              )}
            </span>
          </li>
        ))}
        {failedCarriers.map(([code, r]) => (
          <li key={code} className={s.pickup}>
            <div className={s.pickupMain}>
              <span className={s.pickupTitle}>{carrierName(code)}</span>
              <span className={s.danger}>Its pickups could not be read: {r.error}</span>
            </div>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <Card header={<StepTitle n={2}>{STEP_WORDS.pickups.title}</StepTitle>} headingLevel={2} description={STEP_WORDS.pickups.d} aria-label={STEP_WORDS.pickups.title}>
      <div className={s.cardBody}>
        {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
        {list}
        <div>
          <Button size="sm" onClick={() => setBook(true)} heldReason={permission ?? bookHeld}>
            <Calendar size={13} aria-hidden /> Book a pickup
          </Button>
        </div>
        <p className={s.muted}>{PICKUPS_NOTE}</p>
      </div>
      <BookPickupModal
        open={book}
        onClose={() => setBook(false)}
        heldReason={permission}
        onBooked={async (n) => { setNotice(n); await reload() }}
      />
      <Modal
        open={!!cancel && !!words}
        onClose={() => setCancel(null)}
        title={words?.title}
        subtitle={words?.subtitle}
        closeHeld={cancellingId ? 'Cancelling…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => setCancel(null)} heldReason={cancellingId ? 'Cancelling…' : null}>{words?.keep}</Button>
            <Button variant="danger" onClick={() => { if (cancel) void postCancel(cancel, false) }} heldReason={cancellingId || nexusOnly ? 'Cancelling…' : null}>{words?.confirm}</Button>
          </>
        )}
      >
        <p className={s.p}>{cancel && cancel.carrierCode !== 'SENDCLOUD' ? 'This pickup is recorded in Nexus only: it is cancelled here. Cancel it with the carrier too.' : words?.body}</p>
      </Modal>
      <Modal
        open={!!nexusOnly}
        onClose={() => { setNexusOnly(null); setCancel(null) }}
        title={NEXUS_ONLY_WORDS.title}
        subtitle={NEXUS_ONLY_WORDS.subtitle}
        closeHeld={cancellingId ? 'Cancelling…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => { setNexusOnly(null); setCancel(null) }} heldReason={cancellingId ? 'Cancelling…' : null}>{NEXUS_ONLY_WORDS.keep}</Button>
            <Button variant="danger" onClick={() => { if (nexusOnly) void postCancel(nexusOnly.row, true) }} heldReason={cancellingId ? 'Cancelling…' : null}>{NEXUS_ONLY_WORDS.confirm}</Button>
          </>
        )}
      >
        <p className={s.p}>{nexusOnly?.error}</p>
        <p className={s.p}>{NEXUS_ONLY_WORDS.then}</p>
      </Modal>
    </Card>
  )
}
