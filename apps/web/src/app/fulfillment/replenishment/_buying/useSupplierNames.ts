'use client'

/** Buying — the suppliers for a pick list. Read once and shared by the windows for a minute. */
import { useEffect, useState } from 'react'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { request, SUPPLIERS_API } from './api'
import type { SupplierBoard } from './types'

export interface SupplierName { id: string; name: string; email: string | null; currency: string; active: boolean }
let kept: { of: string; at: number; read: Promise<SupplierName[]> } | null = null
const FRESH = 60_000

export function readSupplierNames(): Promise<SupplierName[]> {
  const of = browserWorkspaceId() ?? ''
  if (!kept || kept.of !== of || Date.now() - kept.at > FRESH) {
    const read = request<SupplierBoard>('GET', `${SUPPLIERS_API}/board`).then((b) => b.rows.map((r) => ({ id: r.id, name: r.name, email: r.email, currency: r.currency, active: r.state !== 'paused' })))
    kept = { of, at: Date.now(), read }
    read.catch(() => { kept = null })
  }
  return kept.read
}
/** After a supplier was made or changed. */
export const forgetSupplierNames = () => { kept = null }

/** null: still reading. A failed read gives an empty list. `all`: the paused ones too. */
export function useSupplierNames(options: { enabled?: boolean; all?: boolean } = {}): SupplierName[] | null {
  const { enabled = true, all = false } = options
  const [names, setNames] = useState<SupplierName[] | null>(null)
  useEffect(() => {
    if (!enabled) return
    let on = true
    readSupplierNames().then((n) => { if (on) setNames(all ? n : n.filter((x) => x.active)) }).catch(() => { if (on) setNames([]) })
    return () => { on = false }
  }, [enabled, all])
  return names
}
