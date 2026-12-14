'use client'

/**
 * One pickup cancel, shared by the carrier window's Pickups tab and End of day's Pickups today (lead ruling 12-11):
 * the confirm's row, the "Cancel in Nexus only" offer, the press in flight, and the keyed POST …/cancel.
 *
 *   askCancel(row)            opens the confirm (`cancel` is that row)
 *   postCancel(row, nexusOnly) one press: Idempotency-Key per pickup and kind (`carrier-pickup-cancel[-nexus-only]:<id>`),
 *                              kept after an unknown answer, so a retry sends the same key
 *   Sendcloud refused (409) or did not answer (502) and the API offers it → `nexusOnly` (its words) for a second confirm
 *   unknown answer             "Outcome unknown", read again; when the re-read shows the pickup is not booked any more
 *                              the key is dropped (the next press is a new command)
 */
import { useRef, useState } from 'react'
import { commandKeyFor, type CommandKey } from '@/lib/command-key'
import { sendKeyed } from './BookPickupForm'
import { cancelKeepsKey, cancelNotice, cancelOutcome, isOpenPickup, type CancelAnswer, type Pickup, type PickupNotice } from './pickupsMetricsModel'

/** Drop a key whose command a real answer or a re-read settled: the next press is a new command. */
function dropKey(slot: CommandKey) {
  const key = slot.pending
  if (key) slot.settle(key, 200, null)
}

const cancelKey = (id: string, nexusOnly: boolean) => commandKeyFor(`carrier-pickup-cancel${nexusOnly ? '-nexus-only' : ''}:${id}`)

const THEN = 'Look at the pickup after the reload before you press Cancel again.'

export interface CancelPickupOptions<R extends { id: string }, N> {
  /** The full URL of POST …/pickups/:id/cancel for this row. */
  url: (row: R) => string
  /** Read the pickups again; its answer is handed to `find`. */
  reload: () => Promise<N>
  /** This row's pickup in a fresh read (undefined: not found / not read). */
  find: (next: N, row: R) => Pickup | undefined
  say: (notice: PickupNotice | null) => void
}

export function useCancelPickup<R extends { id: string }, N>({ url, reload, find, say }: CancelPickupOptions<R, N>) {
  const [cancel, setCancel] = useState<R | null>(null)
  // The refused cancel that may be cancelled in Nexus only, with Sendcloud's words.
  const [nexusOnly, setNexusOnly] = useState<{ row: R; error: string } | null>(null)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  // A second press before React re-renders the held button still sends one request.
  const inFlight = useRef(false)

  const close = () => { setNexusOnly(null); setCancel(null) }

  const postCancel = async (row: R, onlyNexus: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    setCancellingId(row.id)
    say(null)
    const slot = cancelKey(row.id, onlyNexus)
    const unknown = async (description: string) => {
      say({ tone: 'danger', title: 'Outcome unknown', description })
      const fresh = find(await reload(), row)
      if (fresh && !isOpenPickup(fresh)) dropKey(slot)
      close()
    }
    try {
      const sent = await sendKeyed<CancelAnswer>(slot, url(row), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(onlyNexus ? { nexusOnly: true } : {}),
      }, (status, body) => cancelKeepsKey(cancelOutcome(status, body, onlyNexus)))
      const outcome = cancelOutcome(sent.status, sent.body, onlyNexus)
      // Sendcloud refused (409) or did not answer (502): the API's own answer, the pickup is still booked.
      if (outcome === 'offer-nexus-only') {
        setNexusOnly({ row, error: sent.body?.error ?? 'Sendcloud refused the cancel.' })
        await reload()
        return
      }
      if (outcome === 'unknown') {
        await unknown(`${sent.body?.error ?? `Nexus answered ${sent.status}.`} ${THEN}`)
        return
      }
      say(outcome === 'reused'
        ? { tone: 'warning', title: 'Cancel: this press was not sent again', description: 'An earlier cancel of this pickup already reached Nexus. Look at the pickup before you press it again.' }
        : cancelNotice(sent.ok, sent.body, onlyNexus))
      close()
      await reload()
    } catch (e) {
      await unknown(`${e instanceof Error ? e.message : 'No answer.'} ${THEN}`)
    } finally {
      inFlight.current = false
      setCancellingId(null)
    }
  }

  return { cancel, askCancel: setCancel, nexusOnly, cancellingId, postCancel, close }
}
