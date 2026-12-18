'use client'

import { useMemo, type ReactNode } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import { ListFilterContext, type ListFilterHost } from './host'

/**
 * N33 — the one host of every filter bar, for both doors: the person's rights, the choices of a field (read on the server through the
 * rows the person may see: GET `<base>/:list/:field`, `/list-filters` at the office, `/portal/list-filters` at the portal) and whether
 * they left a list's bar open (per person and per list, in this browser; closed the first time: the Owner's 2A).
 */

const answer = z.object({ choices: z.array(z.object({ value: z.string(), label: z.string(), names: z.record(z.string(), z.string()).optional() })), more: z.boolean() })

const keyOf = (person: string, list: string): string => `fw.filterBar.${person}.${list}`

export interface FilterHostProps {
  readonly api: ApiClient
  /** The person the open bars are kept for. */
  readonly person: string
  readonly rights: readonly string[]
  /** Where the choices are read: `/list-filters` (office) or `/portal/list-filters` (portal: the party is the session's, never asked). */
  readonly base: '/list-filters' | '/portal/list-filters'
  readonly children?: ReactNode
}

export function FilterHostProvider({ api, person, rights, base, children }: FilterHostProps) {
  const host = useMemo<ListFilterHost>(() => {
    const held = new Set(rights)
    return {
      can: (permission) => held.has(permission),
      choices: async (list, field, { q, picked, party }) =>
        answer.parse(await api.get(`${base}/${list}/${field}`, { query: { q: q.trim() || undefined, picked: picked.length > 0 ? picked.join(',') : undefined, party: base === '/list-filters' ? party : undefined } })),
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
  }, [api, person, rights, base])
  return <ListFilterContext.Provider value={host}>{children}</ListFilterContext.Provider>
}
