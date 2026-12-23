'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveChanges } from '../../../../record-panels/live'
import { useFloor } from '../../../FloorApp'
import { readBoxes, type Boxes } from './api'
import { BOXES_PAUSE_MS, boxesReadAgainOn } from './live'

/**
 * The boxes to pack on a home page: read only for a person who may pack; all of them while they stand at packing (`here`, the
 * server's word for this device's or this person's department). `again`: anything that means another place or a fresh look. With no network
 * the last list read on this visit stays.
 */
let kept: { readonly person: string; readonly boxes: Boxes } | null = null

/** `waiting`: this device stands nowhere (a tablet with no station, a phone that did not say where): what waits to be packed is said on its first page. */
export function useBoxesHere(again: unknown): { readonly boxes: Boxes | null; readonly waiting: Boxes | null; readonly readAt: number } {
  const { me, api, online } = useFloor()
  const person = me?.permissions.includes('shipping.pack') ? me.worker.id : null
  const [state, setState] = useState<{ readonly boxes: Boxes | null; readonly readAt: number }>(() => ({ boxes: kept !== null && kept.person === person ? kept.boxes : null, readAt: 0 }))
  const read = useCallback(async () => {
    if (!person) return
    const answer = await readBoxes(api, 'home')
    if (!answer.ok) return
    kept = { person, boxes: answer.value }
    setState({ boxes: answer.value, readAt: Date.now() })
  }, [api, person])
  useEffect(() => {
    if (online) void read()
  }, [read, online, again])
  const timer = useRef<number | null>(null)
  const soon = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void read(), BOXES_PAUSE_MS)
  }, [read])
  useEffect(() => () => (timer.current === null ? undefined : window.clearTimeout(timer.current)), [])
  useLiveChanges({ onChange: (change) => (boxesReadAgainOn(change.type) ? soon() : undefined), onReconnect: soon }, person !== null && online)
  const own = person !== null ? state.boxes : null
  return { boxes: own?.here ? own : null, waiting: own && !own.here && own.waiting > 0 ? own : null, readAt: state.readAt }
}
