'use client'

/**
 * End of day › Pickups today (visual pass, board O34EndOfDay): one lane per carrier with parcels or a pickup today,
 * 08:00–20:00 —
 *
 *   Sendcloud            [────────│─────■■■■■────]   Active
 *   1 parcel waiting     15:00–17:00 · Recurring Mon–Fri · booked by the daily job today 04:00
 *   Manual (own courier) [────────│──────────────]   Book
 *   1 parcel waiting     Your own courier: ask it to come … (Book is held: the form asks Sendcloud)
 *                        08:00   11:00   Now 13:48   17:00   20:00
 *
 * Each lane is a DS StageBar meter (the windows as parts, the gaps as track, now as a marker); one bare meter under
 * them is the shared axis (before 08:00 and after 20:00 no Now mark: the head says "before 08:00"). The head says the
 * next pickup with a Countdown. Book a pickup opens the carriers' form in a modal (`_ui/BookPickupModal`); Amazon Buy
 * Shipping's lane offers "Mark picked up" instead (R-V12: POST …/AMAZON_BUY_SHIPPING/pickups keyed, a one-time pickup
 * for today at this minute, recorded in Nexus only); Cancel (one-time pickups only) asks first, then POST …/pickups/:id/cancel keyed
 * (`useCancelPickup`); when Sendcloud refuses and the API offers it, a second confirm "Cancel in Nexus only".
 * Reads and writes need Manage carriers.
 */
import { useState } from 'react'
import { Calendar, PackageCheck } from 'lucide-react'
import { commandKeyFor } from '@/lib/command-key'
import { Banner, Card, Countdown, Modal, useNarrow } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { BookPickupModal } from '../../_ui/BookPickupModal'
import { ReadError } from '../../../_ui/ReadError'
import { carrierPickupsPath, pickupCancelPath, sendKeyed } from '../../carriers/_carriers/BookPickupForm'
import type { BookNotice } from '../../carriers/_carriers/pickupForm'
import { NEXUS_ONLY_WORDS, cancelWords, type PickupNotice } from '../../carriers/_carriers/pickupsMetricsModel'
import { useCancelPickup } from '../../carriers/_carriers/useCancelPickup'
import { type PickupsByCarrier, type Read } from './endOfDayApi'
import {
  BUY_SHIPPING, LANE_FROM, LANE_TO, NO_BOOK_OWN, OWN_COURIER, PICKED_UP_HELP, PICKUPS_NOTE, axisGap, axisMarkers, carrierName, clock, laneNow, nextPickup,
  outsideWords, pickedUpBody, type LaneView, type TodayPickup,
} from './endOfDayModel'
import s from './endOfDay.module.css'

export interface PickupsCardProps {
  read: Read<PickupsByCarrier> | null
  rows: TodayPickup[]
  /** One lane per carrier with parcels or a pickup today. */
  lanes: LaneView[]
  now: Date
  /** No Manage carriers: the reason (reads and writes are held). */
  permission: string | null
  /** Why Book a pickup is held (Sendcloud not connected, still reading); null = it may be pressed. */
  bookHeld: string | null
  /** The warehouse a "Mark picked up" names: the business's only one, else none. */
  warehouseId: string | null
  reload: () => Promise<Read<PickupsByCarrier> | null>
}

/** One key per Rome day: a second press the same day after an unknown answer sends the same command. */
const markKey = (day: string) => commandKeyFor(`carrier-pickup-mark-picked-up:${BUY_SHIPPING}:${day}`)

export function PickupsCard({ read, rows, lanes, now, permission, bookHeld, warehouseId, reload }: PickupsCardProps) {
  // R9: 44 px controls on a phone (board O34EndOfDayPhone; KIT beats the 28 px drawn there).
  const narrow = useNarrow()
  const touch = narrow ? s.touch : undefined
  const [marking, setMarking] = useState(false)
  const [notice, setNotice] = useState<PickupNotice | BookNotice | null>(null)
  const [book, setBook] = useState(false)
  const { cancel, askCancel: setCancel, nexusOnly, cancellingId, postCancel, close: closeCancel } = useCancelPickup<TodayPickup, Read<PickupsByCarrier> | null>({
    url: (row) => `${getBackendUrl()}${pickupCancelPath(row.carrierCode, row.id)}`,
    reload,
    find: (next, row) => next?.data?.pickups[row.carrierCode]?.data?.find((p) => p.id === row.id),
    say: setNotice,
  })

  const words = cancel ? cancelWords(cancel) : null
  const failedCarriers = read?.data ? Object.entries(read.data.pickups).filter(([, r]) => r.error) : []

  const nowAt = laneNow(now)
  const outside = outsideWords(now)
  const span = LANE_TO - LANE_FROM
  const hour = (h: number) => `${String(h).padStart(2, '0')}:00`
  const next = nextPickup(rows, now)

  const markPickedUp = async () => {
    if (marking) return
    setMarking(true)
    setNotice(null)
    const body = pickedUpBody(new Date(), warehouseId)
    try {
      const r = await sendKeyed<{ error?: string }>(markKey(body.scheduledFor.slice(0, 10)), `${getBackendUrl()}${carrierPickupsPath(BUY_SHIPPING)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, (status) => status >= 500)
      if (r.ok) setNotice({ tone: 'success', title: `Amazon Buy Shipping marked picked up at ${body.windowStart}`, description: 'Recorded in Nexus only.' })
      else if (r.status >= 500) setNotice({ tone: 'danger', title: 'Outcome unknown', description: `${r.body?.error ?? `Nexus answered ${r.status}.`} Look at the lane after the reload before you press again.` })
      else setNotice({ tone: 'danger', title: 'Not marked', description: r.body?.error ?? `Nexus answered ${r.status}.` })
    } catch (e) {
      setNotice({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer from Nexus.'} Look at the lane after the reload before you press again.` })
    } finally {
      setMarking(false)
      await reload()
    }
  }
  const markButton = (
    <Button size="sm" className={touch} onClick={() => void markPickedUp()} heldReason={permission ?? (!read?.data ? 'Reading the pickups…' : marking ? 'Marking…' : null)}
      aria-description={PICKED_UP_HELP}>
      <PackageCheck size={13} aria-hidden /> Mark picked up
    </Button>
  )
  // The form asks Sendcloud: never for a parcel that Sendcloud does not carry.
  const bookButton = (label: string, never: string | null = null) => (
    <Button size="sm" className={touch} onClick={() => setBook(true)} heldReason={permission ?? never ?? bookHeld}>
      <Calendar size={13} aria-hidden /> {label}
    </Button>
  )

  let list
  if (permission) list = <p className={s.muted}>{permission}</p>
  else if (read?.error) {
    list = <ReadError thing="the pickups" error={read.error} shown={false} onRetry={() => void reload()} />
  } else if (!read?.data) list = <p className={s.muted}>Reading the pickups…</p>
  else if (lanes.length === 0 && failedCarriers.length === 0) {
    list = <p className={s.muted}>No carrier has parcels or a pickup today.</p>
  } else {
    list = (
      <div className={s.lanes} role="list" aria-label={`Pickup windows, ${hour(8)} to ${hour(20)}`}>
        {lanes.map((l) => (
          <div key={l.code} className={s.lane} role="listitem">
            <div className={s.laneHead}>
              <span className={s.laneName}>{l.name}</span>
              <span className={s.muted}>{l.nText}</span>
            </div>
            <StageBar
              variant="meter"
              label={`${l.name}, ${l.nText}`}
              max={span}
              segments={l.parts}
              markers={nowAt == null ? [] : [{ at: nowAt, label: '' }]}
              words={<>{l.words}{l.pickup?.error && <span className={s.danger}> · {l.pickup.error}</span>}</>}
              wordsText={l.words}
            />
            <span className={s.laneAct}>
              {l.pickups.length ? l.pickups.map((p) => (
                <span key={p.id} className={s.laneAct}>
                  <Tag tone={p.status.tone}>{p.status.label}</Tag>
                  {p.canCancel && (
                    <Button size="sm" variant="quiet" className={touch} aria-label={`Cancel the pickup ${p.title}`} onClick={() => setCancel(p)}
                      heldReason={cancellingId === p.id ? 'Cancelling…' : null}>Cancel</Button>
                  )}
                </span>
              )) : l.code === BUY_SHIPPING ? markButton : bookButton('Book', l.code === OWN_COURIER ? NO_BOOK_OWN : null)}
            </span>
          </div>
        ))}
        {failedCarriers.map(([code, r]) => (
          <div key={code} className={s.lane} role="listitem">
            <div className={s.laneHead}><span className={s.laneName}>{carrierName(code)}</span></div>
            <span className={s.danger}>Its pickups could not be read: {r.error}</span>
          </div>
        ))}
        <div className={s.lane} aria-hidden>
          <span />
          <StageBar
            variant="meter"
            bare
            size="sm"
            label="Time"
            max={span}
            segments={[]}
            // The hours away from now keep their words (they would run into "Now 13:48"); the gap is wider on a phone.
            markers={axisMarkers(nowAt, `Now ${clock(now)}`, axisGap(narrow))}
          />
          <span />
        </div>
      </div>
    )
  }

  const head = (
    <>
      {next && <>Next pickup <b>{next.name}</b> in <Countdown to={next.at.getTime()} label={(t) => t} doneLabel="now" announce={false} /> · </>}
      now {clock(now)}{outside && <> · {outside}: the pickup day is {hour(8)}–{hour(20)}</>}
    </>
  )

  return (
    <Card header="Pickups today" headingLevel={2} description={head} headerAction={bookButton('Book a pickup')} aria-label="Pickups today">
      <div className={s.cardBody}>
        {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
        {list}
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
        onClose={closeCancel}
        title={NEXUS_ONLY_WORDS.title}
        subtitle={NEXUS_ONLY_WORDS.subtitle}
        closeHeld={cancellingId ? 'Cancelling…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={closeCancel} heldReason={cancellingId ? 'Cancelling…' : null}>{NEXUS_ONLY_WORDS.keep}</Button>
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
