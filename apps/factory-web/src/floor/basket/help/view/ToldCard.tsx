'use client'

import { Check, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import type { HeardWords } from '../../../calls/heard'
import { HeardLine } from '../../../calls/view/HeardLine'
import '../help2.css'

/**
 * A call that went out from the basket and has no card of its own there ("I need my leader"): what is on its way, and "By mistake", the
 * one press that takes it back. Nobody has it on a screen: it says so, and what to do. It stands until it is closed or the page is left. Draws;
 * HelpWindow sends.
 */
export function ToldCard({ name, heard = null, onMistake, onClose }: { readonly name: string; /** Who had it on a screen when it went out. */ readonly heard?: HeardWords | null; readonly onMistake: () => void; readonly onClose: () => void }) {
  const t = useT('floor-help2')
  const fw = useFloorWords('floor-help2')
  return (
    <section className="fw-h2-card" data-tone="success" role="status">
      <div className="fw-h2-card-head">
        <span className="fw-h2-card-icon" data-tone="success" aria-hidden>
          <Check />
        </span>
        <div className="fw-h2-card-text">
          <p className="fw-h2-card-title">{t('told.title', { what: name })}</p>
        </div>
      </div>
      {heard ? <HeardLine call={{ status: 'SENT', heard }} /> : null}
      <div className="fw-h2-actions" role="group" aria-label={t('card.answer')}>
        <FloorButton variant="secondary" icon={<X />} onClick={onMistake}>
          {fw('card.mistake')}
        </FloorButton>
        <FloorButton variant="secondary" icon={<Check />} onClick={onClose}>
          {fw('window.close')}
        </FloorButton>
      </div>
    </section>
  )
}
