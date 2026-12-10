'use client'

/**
 * Carrier window › Pickups (Sendcloud only; board O31bCarrierPickups):
 *
 *   Pickups (grid card)   When · Time · Warehouse · Status · Last (Sendcloud's id over the last dispatch or error) · Action
 *                         "Book a pickup" opens the Book a pickup card under it (BookPickupForm)
 *   Cancel…               only on an open row: a confirm, then POST …/pickups/:id/cancel (Sendcloud first). When Sendcloud
 *                         refuses and the API offers it, a second stacked confirm "Cancel in Nexus only"
 *   footer                today's pickups of every carrier are on End of day (a link once that page is live)
 *
 * Book pickup and both cancels post with an Idempotency-Key (`sendKeyed`), one key per press; a retry after an
 * unknown answer sends the same key.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Calendar } from 'lucide-react'
import { Banner, Card, EmptyState, Modal } from '@/design-system/components'
import { GridCard, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, type CommandKey } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { outboundHref, outboundRoute } from '../../_lib/outboundRoutes'
import { BookPickupForm, PICKUP_PATH, sendKeyed, useBookPickup } from './BookPickupForm'
import { NOT_CONNECTED_HELD, type Notice } from './carrierWindowModel'
import type { PickupCarrier, PickupWarehouse } from './pickupForm'
import {
  NEXUS_ONLY_WORDS, cancelKeepsKey, cancelNotice, cancelOutcome, cancelWords, isOpenPickup, pickupRows,
  type CancelAnswer, type Pickup, type PickupRow,
} from './pickupsMetricsModel'
import s from './carriers.module.css'

interface PickupsRead { items: Pickup[]; carriers: PickupCarrier[]; carriersError: string | null; warehouses: PickupWarehouse[] }

async function readPickups(): Promise<PickupsRead> {
  const get = (path: string) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
  const [p, w] = await Promise.all([get(PICKUP_PATH), get('/api/fulfillment/warehouses?shared=include')])
  const pb = (await p.json().catch(() => null)) as { items?: Pickup[]; carriers?: PickupCarrier[]; carriersError?: string; error?: string } | null
  if (!p.ok) throw new Error(pb?.error ?? `Nexus answered ${p.status}.`)
  const wb = (await w.json().catch(() => null)) as { items?: PickupWarehouse[]; error?: string } | null
  if (!w.ok) throw new Error(wb?.error ?? `Nexus answered ${w.status}.`)
  return { items: pb?.items ?? [], carriers: pb?.carriers ?? [], carriersError: pb?.carriersError ?? null, warehouses: wb?.items ?? [] }
}

/** Drop a key whose command a real answer or a re-read settled: the next press is a new command. */
function dropKey(slot: CommandKey) {
  const key = slot.pending
  if (key) slot.settle(key, 200, null)
}

const cancelKey = (id: string, nexusOnly: boolean) => commandKeyFor(`carrier-pickup-cancel${nexusOnly ? '-nexus-only' : ''}:${id}`)

interface PickupsContext { askCancel: (row: PickupRow) => void; heldReason: string | null; cancellingId: string | null }

function WhenCell({ data }: ICellRendererParams<PickupRow>) {
  return data ? <span className="nds-cell-strong">{data.when}</span> : null
}

function StatusCell({ data }: ICellRendererParams<PickupRow>) {
  return data ? <Tag tone={data.status.tone}>{data.status.label}</Tag> : null
}

function LastCell({ data }: ICellRendererParams<PickupRow>) {
  if (!data) return null
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className={`nds-cell-title-row${data.refMono ? ` ${s.mono}` : ''}`}>{data.ref}</div>
        <div className={`nds-cell-sub${data.lastFailed ? ` ${s.cellSubDanger}` : ''}`} title={data.last}><span>{data.last}</span></div>
      </div>
    </div>
  )
}

function ActionCell({ data, context }: ICellRendererParams<PickupRow, unknown, PickupsContext>) {
  if (!data || !context || !data.open) return null
  const held = context.heldReason ?? (context.cancellingId === data.id ? 'Cancelling…' : null)
  return <Button size="sm" aria-label={`Cancel the pickup ${data.when}`} onClick={() => context.askCancel(data)} heldReason={held}>Cancel…</Button>
}

const COLUMNS: ColDef<PickupRow>[] = [
  { colId: 'when', headerName: 'When', cellRenderer: WhenCell, minWidth: 170, flex: 1.1, tooltipField: 'when' },
  { colId: 'time', headerName: 'Time', field: 'time', minWidth: 110, flex: 0.6 },
  { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouse', minWidth: 110, flex: 0.6 },
  { colId: 'status', headerName: 'Status', cellRenderer: StatusCell, minWidth: 110, flex: 0.6 },
  { colId: 'last', headerName: 'Last', cellRenderer: LastCell, minWidth: 240, flex: 1.6 },
  { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, minWidth: 110, flex: 0.5 },
]
const ROW_ID = (p: { data: PickupRow }) => p.data.id

export function PickupsTab({ connected, heldReason, say }: { connected: boolean; heldReason: string | null; say: (n: Notice | null) => void }) {
  const [data, setData] = useState<PickupsRead | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [book, setBook] = useState(false)
  // The card closed (Cancel, or booked): the focus goes back to Book a pickup, never to the page.
  const bookButton = useRef<HTMLButtonElement>(null)
  const [returnFocus, setReturnFocus] = useState(false)
  useEffect(() => {
    if (!returnFocus || book) return
    setReturnFocus(false)
    bookButton.current?.focus()
  }, [returnFocus, book])
  const [cancel, setCancel] = useState<PickupRow | null>(null)
  // The refused cancel that may be cancelled in Nexus only, with Sendcloud's words.
  const [nexusOnly, setNexusOnly] = useState<{ row: PickupRow; error: string } | null>(null)
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const read = useCallback(async () => {
    setError(null)
    try {
      const next = await readPickups()
      setData(next)
      return next
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The pickups did not answer.')
      return null
    }
  }, [])
  useEffect(() => { void read() }, [read])

  const booking = useBookPickup({
    carriers: data?.carriers ?? [],
    carriersError: data?.carriersError ?? null,
    warehouses: data?.warehouses ?? [],
    heldReason: heldReason ?? (connected ? null : NOT_CONNECTED_HELD),
    onWarehouse: (w) => setData((d) => (d ? { ...d, warehouses: d.warehouses.map((x) => (x.id === w.id ? w : x)) } : d)),
    onBooked: async (notice, done) => {
      say(notice)
      if (done) { setBook(false); setReturnFocus(true) }
      await read()
    },
  })

  const rows = useMemo(() => (data ? pickupRows(data.items, data.warehouses, Date.now()) : []), [data])

  /** One cancel press. Answers whether the row is settled (the confirms close). */
  // A second press before React re-renders the held button still sends one request.
  const cancelInFlight = useRef(false)
  const postCancel = async (row: PickupRow, onlyNexus: boolean) => {
    if (cancellingId || cancelInFlight.current) return
    cancelInFlight.current = true
    setCancellingId(row.id)
    say(null)
    const slot = cancelKey(row.id, onlyNexus)
    const then = 'Look at the pickup after the reload before you press Cancel again.'
    const unknown = async (description: string) => {
      say({ tone: 'danger', title: 'Outcome unknown', description })
      const next = await read()
      const fresh = next?.items.find((p) => p.id === row.id)
      // The re-read shows it is no longer booked: done, the next press is a new command.
      if (fresh && !isOpenPickup(fresh)) dropKey(slot)
      setCancel(null)
      setNexusOnly(null)
    }
    try {
      const sent = await sendKeyed<CancelAnswer>(slot, `${getBackendUrl()}${PICKUP_PATH}/${encodeURIComponent(row.id)}/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(onlyNexus ? { nexusOnly: true } : {}),
      }, (status, body) => cancelKeepsKey(cancelOutcome(status, body, onlyNexus)))
      const outcome = cancelOutcome(sent.status, sent.body, onlyNexus)
      // Sendcloud refused (409) or did not answer (502): the API's own answer, the pickup is still booked.
      if (outcome === 'offer-nexus-only') {
        setNexusOnly({ row, error: sent.body?.error ?? 'Sendcloud refused the cancel.' })
        await read()
        return
      }
      if (outcome === 'unknown') {
        await unknown(`${sent.body?.error ?? `Nexus answered ${sent.status}.`} ${then}`)
        return
      }
      say(outcome === 'reused'
        ? { tone: 'warning', title: 'Cancel: this press was not sent again', description: 'An earlier cancel of this pickup already reached Nexus. Look at the pickup before you press it again.' }
        : cancelNotice(sent.ok, sent.body, onlyNexus))
      setCancel(null)
      setNexusOnly(null)
      await read()
    } catch (e) {
      await unknown(`${e instanceof Error ? e.message : 'No answer.'} ${then}`)
    } finally {
      cancelInFlight.current = false
      setCancellingId(null)
    }
  }

  const context = useMemo<PickupsContext>(() => ({ askCancel: setCancel, heldReason, cancellingId }), [heldReason, cancellingId])
  const closeBook = () => { booking.reset(); setBook(false); setReturnFocus(true) }
  const words = cancel ? cancelWords(cancel) : null
  const endOfDay = outboundRoute('endOfDay')

  return (
    <div className={s.body}>
      {!connected && <Banner tone="warning" title="Sendcloud is not connected">Pickups are booked through its connection: connect it on the Connect tab first.</Banner>}
      {error ? (
        <Banner tone="danger" title="The pickups could not be read" action={<Button size="sm" onClick={() => void read()}>Try again</Button>}>{error}</Banner>
      ) : (
        <GridCard
          toolbar={(
            <GridToolbar
              count="Pickups"
              right={(
                <Button ref={bookButton} size="sm" onClick={() => setBook(true)}
                  heldReason={heldReason ?? (!connected ? NOT_CONNECTED_HELD : !data ? 'Reading the pickups…' : book ? 'The Book a pickup card is open below.' : null)}>
                  <Calendar size={13} aria-hidden /> Book a pickup
                </Button>
              )}
            />
          )}
        >
          {data && !rows.length ? (
            <EmptyState title="No pickups yet" description="Book one: a carrier then comes to the warehouse for the day's parcels." />
          ) : (
            <NexusGrid<PickupRow> plain density="compact" rows="two-line" rowData={rows} columnDefs={COLUMNS} getRowId={ROW_ID} context={context} loading={!data} />
          )}
        </GridCard>
      )}
      {book && data && (
        <Card header="Book a pickup" headingLevel={3}>
          <BookPickupForm {...booking.form} autoFocus />
          <div className={`${s.row} ${s.rowTop12} ${s.end}`}>
            <Button size="sm" onClick={closeBook} heldReason={booking.busy ? 'Booking…' : null}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={() => void booking.submit()} heldReason={booking.held}>Book pickup</Button>
          </div>
        </Card>
      )}
      <p className={s.p}>
        Today&apos;s pickups for every carrier are on{' '}
        {endOfDay.live ? <Link className="nds-cell-title-link" href={outboundHref('endOfDay')}>End of day</Link> : 'End of day'}.
      </p>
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
        <p className={s.p}>{words?.body}</p>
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
        <p className={`${s.p} ${s.rowTop12}`}>{NEXUS_ONLY_WORDS.then}</p>
      </Modal>
    </div>
  )
}
