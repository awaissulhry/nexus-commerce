'use client'

/**
 * Insights › Order sizes › "Use as reorder qty": the size becomes the reorder quantity of this ONE SKU (Rules › Reorder settings,
 * PUT …/rules/:productId, source `insights-eoq`). It asks with old → new and says that it counts for all places. The settings are
 * read again when the dialog opens; a save on a number that somebody changed meanwhile is refused (409) and says the new one.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Banner, KeyValue, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { answerError } from '../_plan/planWords'
import { qtyWords, type EoqRow } from './insightsModel'
import s from '../_health/health.module.css'

interface Stored { reorderQuantity: number | null; updatedAt: string | null }

export function UseQtyDialog({ row, rows, narrow, heldReason, onClose, onSaved }: {
  row: EoqRow & { eoq: number }
  rows: readonly EoqRow[]
  narrow: boolean
  heldReason: string | null
  onClose: () => void
  onSaved: (words: string) => void
}) {
  const url = `${getBackendUrl()}/api/fulfillment/replenishment/rules/${encodeURIComponent(row.productId)}`
  const [stored, setStored] = useState<Stored | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const read = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      const body = (await res.json().catch(() => null)) as Partial<Stored> | null
      if (res.ok && body && 'reorderQuantity' in body) setStored({ reorderQuantity: body.reorderQuantity ?? null, updatedAt: body.updatedAt ?? null })
      else setProblem(`The reorder settings could not be read: ${answerError(body, res.status)}`)
    } catch {
      setProblem('Nexus did not answer. Nothing was changed.')
    }
  }, [url])
  useEffect(() => { void read() }, [read])

  const save = async () => {
    if (!stored || running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedUpdatedAt: stored.updatedAt, source: 'insights-eoq', reorderQuantity: row.eoq }) })
      const body = (await res.json().catch(() => null)) as { code?: string; current?: Stored } | null
      if (res.ok) { onSaved(`Reorder quantity of ${row.sku}: ${row.eoq}.`); return }
      if (res.status === 409 && body?.current) {
        setStored({ reorderQuantity: body.current.reorderQuantity, updatedAt: body.current.updatedAt })
        setProblem('Somebody changed the reorder settings of this SKU after you opened this. Nothing was saved: look at the numbers again.')
      } else setProblem(`Not saved: ${answerError(body, res.status)}`)
    } catch {
      setProblem('Nexus did not answer. Close this and look at the list: it says the number that counts now.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const words = qtyWords(row, stored?.reorderQuantity ?? null, rows)
  const same = stored?.reorderQuantity === row.eoq
  const held = heldReason ?? (busy ? 'Saving…' : !stored ? (problem ? 'The settings could not be read' : 'Reading the settings…') : same ? 'It is this number already' : null)
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      busy={busy}
      title={`Reorder quantity of ${row.sku}`}
      subtitle={row.name}
      footer={(
        <>
          <Button touch={narrow} onClick={onClose}>Cancel</Button>
          <Button touch={narrow} variant="primary" heldReason={held} onClick={() => void save()}>Set to {row.eoq}</Button>
        </>
      )}
    >
      <div className={s.cardBody}>
        <KeyValue items={[{ label: 'Now → new', value: <strong>{stored ? words.change : '…'}</strong> }]} />
        <p className={s.muted}>{words.text}{words.others ? ` ${words.others}` : ''}</p>
        {problem && <Banner tone="danger" title={stored ? 'Look again' : 'Not read'}>{problem}</Banner>}
      </div>
    </Modal>
  )
}
