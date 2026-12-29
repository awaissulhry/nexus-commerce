import { useEffect, useRef } from 'react'
import type { ApiClient } from '../lib/api/client'
import { fetchMe, floorMeSchema, type FloorMe } from './api'

/**
 * The office gives a person their job (or another one) while they stand signed in at the tablet: the screen follows by itself, nobody signs
 * out and in for it. Two ways it hears of it: whoever has no job yet is asked for every few seconds, everybody else with the asks that keep
 * the session (session-heartbeat.ts).
 */

/**
 * Nobody chose what this person does here: the pages say so, and open by themselves once it is chosen. Not somebody who must choose a new PIN
 * first: until then the server gives them no right either.
 */
export const hasNoJob = (me: Pick<FloorMe, 'permissions' | 'pinMustChange'> | null): boolean => me !== null && me.permissions.length === 0 && !me.pinMustChange

/**
 * This site writes only the station on a record of work, and the person's own phone has none: nothing can be recorded on it. It says so
 * before a press, not after it. Reading and calling for help go on.
 */
export const recordsNothing = (me: Pick<FloorMe, 'workNames' | 'device'> | null): boolean => me !== null && me.workNames === 'STATION' && me.device.mode === 'PHONE' && me.device.station === null

export const sameRights = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((right) => other.includes(right))

/** The office changed something a page of this person stands on. */
export const isNews = (said: Pick<FloorMe, 'permissions' | 'workNames'>, here: Pick<FloorMe, 'permissions' | 'workNames'>): boolean => !sameRights(said.permissions, here.permissions) || said.workNames !== here.workNames

export const JOB_ASK_MS = 10_000

export function useRightsNow({ me, api, online, take, ended }: { readonly me: FloorMe | null; readonly api: ApiClient; readonly online: boolean; readonly take: (me: FloorMe) => void; /** The server knows nobody signed in here any more. */ readonly ended: () => void }) {
  const now = useRef({ me, take, ended })
  now.current = { me, take, ended }
  /** Takes what the server says of the same person, when their job, or what a record of work names, is another one now. */
  const heard = useRef((answer: unknown) => {
    const said = floorMeSchema.safeParse(answer)
    const { me: here, take: took } = now.current
    if (said.success && here && said.data.worker.id === here.worker.id && isNews(said.data, here)) took(said.data)
  })
  const waits = hasNoJob(me) ? me!.worker.id : null
  useEffect(() => {
    if (waits === null || !online) return
    let live = true
    const ask = async () => {
      const answer = await fetchMe(api)
      if (!live || !answer.ok) return
      if (answer.value) return heard.current(answer.value)
      clearInterval(timer)
      now.current.ended()
    }
    const timer = setInterval(() => void ask(), JOB_ASK_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [api, online, waits])
  return heard.current
}
