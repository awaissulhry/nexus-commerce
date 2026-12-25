import { useEffect, useRef } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { fetchDevice, type DeviceInfo } from '../api'

/**
 * The names a tablet offers ("Pick your name") come with its own answer, which it read when its page started: a tablet on a wall starts once
 * in weeks, and a new factory connects it before it adds its people. So it reads them again, quietly:
 *
 *   when the sign-in page opens     so that every person who signs in works with the people of today (a second name, a training)
 *   when the names are opened       somebody looks for their name now
 *   every `NAMES_LOOK_MS`           while nobody is there to pick: whoever waits sees the first name come. Never under a list that stands: a new
 *                                   name would move the others under the finger
 *
 * A read that fails changes nothing and says nothing: the page's own words say that there is no network.
 */
export const NAMES_LOOK_MS = 5_000
/** A read that has not come back by then is given up: the next one goes. */
const GIVE_UP_MS = 15_000

/** How long until the names are read again by themselves; null: they are not. */
export const looksAgainAfter = (page: { readonly names: boolean; readonly people: number; readonly online: boolean }): number | null => (page.names && page.people === 0 && page.online ? NAMES_LOOK_MS : null)

/** Other names than before stand on the screen, or in another order. */
export const namesMoved = (was: Pick<DeviceInfo, 'roster'> | null, now: Pick<DeviceInfo, 'roster'>): boolean => JSON.stringify((was?.roster ?? []).map((one) => one.id)) !== JSON.stringify(now.roster.map((one) => one.id))
const REST_MS = 600
/** A press on a name right after they moved was meant for another one: it takes nothing (as in a window whose inside moved, ../frame/window-ground.ts). */
export const mayPickName = (movedAt: number, now: number): boolean => now - movedAt >= REST_MS

/** One quiet read. `take` gets the answer only when something in it is new: the page is not drawn again for nothing. */
export async function readNames(api: ApiClient, known: DeviceInfo | null, take: (device: DeviceInfo) => void): Promise<void> {
  const answer = await fetchDevice(api)
  if (answer.ok && answer.value && JSON.stringify(answer.value) !== JSON.stringify(known)) take(answer.value)
}

export function useFreshNames(input: { readonly api: ApiClient; readonly device: DeviceInfo | null; readonly names: boolean; readonly online: boolean; readonly take: (device: DeviceInfo) => void }): void {
  const { api, names, online } = input
  const now = useRef(input)
  now.current = input
  const every = looksAgainAfter({ names, online, people: input.device?.roster.length ?? 0 })
  useEffect(() => {
    if (!online) return
    let live = true
    let since: number | null = null
    const look = () => {
      // One at a time, and never for a screen that nobody sees.
      if ((since !== null && Date.now() - since < GIVE_UP_MS) || document.visibilityState === 'hidden') return
      const mine = (since = Date.now())
      void readNames(api, now.current.device, (device) => (live ? now.current.take(device) : undefined)).finally(() => (since = since === mine ? null : since))
    }
    look()
    const timer = every === null ? null : window.setInterval(look, every)
    return () => {
      live = false
      if (timer !== null) window.clearInterval(timer)
    }
  }, [api, names, online, every])
}
