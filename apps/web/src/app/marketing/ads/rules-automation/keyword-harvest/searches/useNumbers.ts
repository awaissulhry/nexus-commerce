'use client'

/** The weeks and the places of the searches a person sees: one read for a page of the list, none for each row. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { readNumbers } from '../_shared/harvestApi'
import type { TermNumbers } from '../_shared/types'
import type { Row } from './searchModel'

const AT_ONCE = 100
export interface Numbers { of: (id: string) => TermNumbers | null; /** The read of this one failed. */ failed: boolean; /** Reads what is missing of these. */ want: (rows: readonly Row[]) => void; version: number }

/** `full`: one search at a time, with the day it was first seen and first sold. A new `stamp` (new numbers of the shop) forgets all. */
export function useNumbers(stamp: string, full = false): Numbers {
  const kept = useRef(new Map<string, TermNumbers>()), asked = useRef(new Set<string>()), [version, setVersion] = useState(0), [failed, setFailed] = useState(false)
  useEffect(() => { kept.current.clear(); asked.current.clear(); setFailed(false); setVersion((n) => n + 1) }, [stamp])
  const want = useCallback((rows: readonly Row[]) => {
    const missing = rows.filter((r) => !asked.current.has(r.id) && r.c.sources.length > 0)
    if (!missing.length) return
    for (const r of missing) asked.current.add(r.id)
    for (let i = 0; i < missing.length; i += full ? 1 : AT_ONCE) {
      const part = missing.slice(i, i + (full ? 1 : AT_ONCE))
      void readNumbers(part.map((r) => ({ id: r.id, term: r.c.term, adGroupIds: r.c.sources.slice(0, 50).map((s) => s.adGroup.id) }))).then(
        (a) => { for (const [id, n] of Object.entries(a.items)) kept.current.set(id, n); setFailed(false); setVersion((n) => n + 1) },
        () => { for (const r of part) asked.current.delete(r.id); setFailed(true) })
    }
  }, [full])
  return { of: useCallback((id: string) => kept.current.get(id) ?? null, []), failed, want, version }
}
