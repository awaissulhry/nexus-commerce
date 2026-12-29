'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { SupplierRow } from '../api'

/** The typed name is no supplier of ours: said, and one press writes it down. View only: `onMake` makes it; null: it did not go. */
export function NoSupplier({ typed, found, onMake, onMade }: { readonly typed: string; /** The answer for what was typed last; null: none yet. */ readonly found: { readonly q: string; readonly results: readonly SupplierRow[] | null } | null; /** Absent: this person makes none. */ readonly onMake?: ((name: string) => Promise<SupplierRow | null>) | undefined; readonly onMade: (row: SupplierRow) => void }) {
  const t = useT('library')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const name = typed.trim()
  if (name.length < 2 || !found || found.q !== typed || found.results === null || found.results.length > 0) return null
  const make = async () => {
    setBusy(true)
    const row = await onMake!(name)
    setBusy(false)
    setFailed(row === null)
    if (row) onMade(row)
  }
  return (
    <div className="fw-lib-hint" role="status">
      {t('newMaterial.supplierNone')}{' '}
      {onMake ? (
        <Button size="sm" heldReason={busy ? t('newMaterial.supplierBusy') : null} onClick={() => void make()}>
          <Plus size={14} aria-hidden /> {t('newMaterial.supplierMake', { name })}
        </Button>
      ) : (
        t('newMaterial.supplierAsk')
      )}
      {failed ? <p>{t('newMaterial.supplierFailed')}</p> : null}
    </div>
  )
}
