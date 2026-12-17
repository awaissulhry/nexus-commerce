'use client'

import { useMemo, type ReactNode } from 'react'
import { z } from 'zod'
import { ListFilterContext, type ListFilterHost } from '../../../list-frame/filters/host'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'

/**
 * N33 — the Office's side of every filter bar, mounted once by the Office shell: the person's rights, the choices of a field (GET
 * /list-filters/:list/:field, read through the rows the person may see) and whether they left a list's bar open (per person and per
 * list, in this browser; closed the first time: the Owner's 2A).
 */

const answer = z.object({ choices: z.array(z.object({ value: z.string(), label: z.string(), names: z.record(z.string(), z.string()).optional() })), more: z.boolean() })

const keyOf = (person: string, list: string): string => `fw.filterBar.${person}.${list}`

export function ListFilterProvider({ children }: { children?: ReactNode }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const person = session.user.id
  const rights = session.permissions
  const host = useMemo<ListFilterHost>(() => {
    const held = new Set(rights)
    return {
      can: (permission) => held.has(permission),
      choices: async (list, field, { q, picked, party }) => answer.parse(await api.get(`/list-filters/${list}/${field}`, { query: { q: q.trim() || undefined, picked: picked.length > 0 ? picked.join(',') : undefined, party } })),
      readOpen: (list) => {
        try {
          return window.localStorage.getItem(keyOf(person, list)) === '1'
        } catch {
          return false // storage refused (a private window): closed
        }
      },
      writeOpen: (list, open) => {
        try {
          if (open) window.localStorage.setItem(keyOf(person, list), '1')
          else window.localStorage.removeItem(keyOf(person, list))
        } catch {
          // storage refused: the choice holds for this page only
        }
      },
    }
  }, [api, person, rights])
  return <ListFilterContext.Provider value={host}>{children}</ListFilterContext.Provider>
}
