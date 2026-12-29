'use client'

/**
 * The question before products move to Deleted. It names what goes, says that everything comes back exactly with Restore, and
 * — the part that matters — that a listing which is live stays on sale, with the true number, before the press. "End the
 * listings first…" opens the Publish window on these products, which asks its own question; nothing ends by itself.
 */
import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'

import type { ProductRow } from '../_types'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { inParts, selectionWords } from './quickChangeModel'
import { sellingSentence, type SellingNow } from './sellingNow'
import styles from './styles.module.css'

const SHOWN = 6
type Check = { state: 'reading' } | { state: 'known'; now: SellingNow } | { state: 'unknown' }

export function DeleteQuestion({ rows, onCancel, onDelete, onEndListings }: { rows: readonly ProductRow[]; onCancel: () => void; onDelete: () => void; onEndListings: () => void }) {
  const [check, setCheck] = useState<Check>({ state: 'reading' })
  const ids = rows.map((r) => r.id).join(',')
  const many = rows.length > 1
  const read = useCallback(async (signal: AbortSignal) => {
    setCheck({ state: 'reading' })
    try {
      const now = await inParts<SellingNow & { errors?: Array<{ id: string; error: string }> }>(ids.split(','), async (part) => {
        const res = await fetch(`${getBackendUrl()}/api/products/selling-now?${new URLSearchParams({ ids: part.join(',') })}`, { cache: 'no-store', signal })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return (await res.json()) as SellingNow
      })
      if (now.errors) throw new Error(now.errors[0].error)
      setCheck({ state: 'known', now: { ...now, channels: [...new Set(now.channels)] } })
    } catch { if (!signal.aborted) setCheck({ state: 'unknown' }) }
  }, [ids])
  useEffect(() => { const c = new AbortController(); void read(c.signal); return () => c.abort() }, [read])

  const warning = check.state === 'known' ? sellingSentence(check.now, rows.length)
    : check.state === 'unknown' ? 'Nexus could not check whether this is still on sale. Deleting never takes a listing off a channel.' : null
  return (
    <Modal
      open
      onClose={onCancel}
      size="lg"
      title={`Delete ${selectionWords(rows)}?`}
      subtitle={`${many ? 'They move to Deleted and stay' : 'It moves to Deleted and stays'} there. Restore brings everything back exactly.`}
      footer={<>
        <Button data-autofocus onClick={onCancel}>Cancel</Button>
        <span className="grow" />
        {/* The number has to be read before the press: the button waits for the check (or for its failure). */}
        <Button variant="danger" heldReason={check.state === 'reading' ? 'Checking where it is on sale…' : null} onClick={onDelete}><Trash2 size={13} aria-hidden /> Delete</Button>
      </>}
    >
      <div className={styles.deleteBody}>
        <ul className={styles.deleteList}>
          {rows.slice(0, SHOWN).map((row) => (
            <li key={row.id}><b>{row.sku}</b> {row.variant ? `${row.variant} · ` : ''}{row.name}{(row.childCount ?? 0) > 0 && row.parentId === null ? ` · ${row.childCount} ${row.childCount === 1 ? 'variation' : 'variations'}` : ''}</li>
          ))}
          {rows.length > SHOWN && <li>and {rows.length - SHOWN} more</li>}
        </ul>
        {check.state === 'reading' && <p className={styles.deleteReading} role="status">Checking where it is on sale…</p>}
        {warning && (
          <Banner tone={check.state === 'known' ? 'danger' : 'warning'} title={check.state === 'known' ? 'Still on sale' : undefined}
            action={<Button size="sm" onClick={onEndListings}>End the listings first…</Button>}>{warning}</Banner>
        )}
        {check.state === 'known' && !warning && <p className={styles.deleteReading}>{many ? 'None of them is' : 'It is not'} on sale on any channel.</p>}
      </div>
    </Modal>
  )
}
