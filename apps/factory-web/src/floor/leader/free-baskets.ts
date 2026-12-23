import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import { floorRead } from '../tasks/shared/task-api'

/**
 * Baskets of people who left the leader's team ("3 baskets of Omar are free now"): the first page of the leader's phone says it, as a leader
 * need not have an office login with a bell. The line goes by itself once somebody works on them.
 */

const schema = z.object({ people: z.array(z.object({ workerId: z.string(), name: z.string(), baskets: z.number().int() })) })
export type FreeBaskets = z.infer<typeof schema>['people'][number]

export const readFreeBaskets = (api: ApiClient) => floorRead(api, '/people/floor/free-baskets', { schema })

/** Read with the team (`readAt` changes when the team was read again); a read that fails says nothing: the baskets stand below all the same. */
export function useFreeBaskets(api: ApiClient, online: boolean, readAt: number | null): readonly FreeBaskets[] {
  const [people, setPeople] = useState<readonly FreeBaskets[]>([])
  useEffect(() => {
    if (!online || readAt === null) return
    let live = true
    void readFreeBaskets(api).then((answer) => {
      if (live) setPeople(answer.ok ? answer.value.people : [])
    })
    return () => {
      live = false
    }
  }, [api, online, readAt])
  return people
}
