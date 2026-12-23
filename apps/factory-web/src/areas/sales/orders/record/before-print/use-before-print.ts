'use client'

import { useEffect, useMemo, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import type { Order } from '../../api'
import { printStartPreview, readPrintMaterials, type MaterialsRead, type PrintPreview } from '../print/api'
import { checkDoorsOf, missingRowsOf, saysWhatIsMissing, type BeforePrint } from './model'
import { materialSolverOf } from '@nexus/factory-domain/production/print-start/material'

const NOBODY: readonly string[] = Object.freeze([])

/**
 * What the first print of an order still waits for, read ONCE for its page: the list on top, the next step, the band's button and what waits
 * all say this one answer. Null: the order is not confirmed, or it printed already.
 */
export function useBeforePrint(api: ApiClient, order: Order | null, mayPrint: boolean, hearsWaits = true, permissions: readonly string[] = NOBODY): BeforePrint | null {
  const doors = useMemo(() => checkDoorsOf(permissions), [permissions])
  const [preview, setPreview] = useState<PrintPreview | null>(null)
  const [materials, setMaterials] = useState<MaterialsRead | null>(null)
  const [checks, setChecks] = useState<BeforePrint['checks']>('reading')
  // What the print needs changes on other pages too (a certificate, a hold, the credit): back on this one, it is asked again.
  const [back, setBack] = useState(0)
  const asks = order !== null && saysWhatIsMissing(order)
  const id = order?.id ?? null
  const version = order?.version ?? null
  useEffect(() => {
    // The print's checks are read only by who may print; everybody else who hears of it still reads which price comes later.
    if (!asks || !mayPrint || id === null) return
    const abort = new AbortController()
    printStartPreview(api, id, abort.signal).then(
      (read) => {
        setPreview(read)
        setChecks('read')
      },
      () => (abort.signal.aborted ? undefined : setChecks('failed')),
    )
    readPrintMaterials(api, id, abort.signal).then(setMaterials, () => undefined)
    return () => abort.abort()
  }, [api, id, version, asks, mayPrint, back])
  useEffect(() => {
    if (!asks || !mayPrint) return
    const again = () => setBack((now) => now + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [asks, mayPrint])
  return useMemo(() => {
    if (!asks || order === null) return null
    const rows = missingRowsOf(mayPrint ? preview : null, order.lines, { ...(materials ? { planned: materials.planned, short: materials.missing.length, materialSolver: materialSolverOf(materials.missing) } : {}), hearsWaits })
    return { rows, materials, checks: mayPrint ? checks : 'read', stops: rows.filter((row) => row.stops).length, doors }
  }, [asks, order, preview, materials, checks, mayPrint, hearsWaits, doors])
}
