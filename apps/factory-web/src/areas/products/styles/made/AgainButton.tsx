'use client'

import { Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { MADE_NS } from './model'
import { useVersionAgain } from './MadeTab'

/** "Go back to this one": an old version is in use again, in one press, with Undo. Nothing is deleted. */
export function AgainButton({ styleId, version, onChanged }: { styleId: string; version: { readonly id: string; readonly revision: number }; onChanged: () => void }) {
  const t = useT(MADE_NS)
  const { busy, stops, again, window } = useVersionAgain({ styleId, onChanged })
  return (
    <span className="fw-made-again">
      <Button size="sm" heldReason={busy ? t('busy') : null} aria-label={t('againOf', { version: version.revision })} onClick={() => again(version)}>
        <Undo2 size={13} aria-hidden /> {t('again')}
      </Button>
      {stops.length > 0 && (
        <small role="alert" className="fw-made-stops">
          {stops.join(' ')}
        </small>
      )}
      {window}
    </span>
  )
}
