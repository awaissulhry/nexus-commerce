'use client'

import Link from 'next/link'
import { Plus } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useBuyingWords } from '../words'

/** "New supplier…" under a list of names to pick from: it is written down in a tab of its own, so what the person began here stays. View only. */
export function NewSupplier({ prefix }: { readonly prefix: string }) {
  const t = useBuyingWords()
  return (
    <div className="fw-bn-hint">
      <Button size="sm" variant="quiet" asChild>
        <Link href={`${prefix}/purchasing/suppliers?new=1`} target="_blank" rel="noopener">
          <Plus size={14} aria-hidden /> {t('window.newSupplier')}
        </Link>
      </Button>
      <span className="fw-bn-hint">{t('window.newSupplierHint')}</span>
    </div>
  )
}
