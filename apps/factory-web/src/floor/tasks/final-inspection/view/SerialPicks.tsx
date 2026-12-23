'use client'

import { Check, Tag } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { readOnGarment } from '@nexus/factory-domain/quality/release/numbers'
import { useT } from '../../../../lib/i18n/provider'
import type { ReadySerial } from '../model'

/** Garments that each have a number of their own are released by it: one tap puts one in or out. */
export function SerialPicks({ serials, releasable, picked, onPick }: { readonly serials: readonly ReadySerial[]; readonly releasable: number; readonly picked: ReadonlySet<string>; readonly onPick: (id: string) => void }) {
  const t = useT('floor-final')
  return (
    <section className="fw-floor-stack" aria-labelledby="fw-final-serials">
      <h3 id="fw-final-serials" className="fw-floor-subtitle">
        {t('release.which')}
      </h3>
      <p className="fw-floor-muted">{t(readOnGarment({ releasable, readySerials: serials }) ? 'release.whichRead' : 'release.whichLead')}</p>
      <div className="fw-final-picks" role="group" aria-labelledby="fw-final-serials">
        {serials.map(({ id, serial }) => (
          <FloorButton key={id} size="lg" variant={picked.has(id) ? 'primary' : 'secondary'} icon={picked.has(id) ? <Check /> : <Tag />} aria-pressed={picked.has(id)} onClick={() => onPick(id)}>
            <bdi className="fw-floor-card-code">{serial}</bdi>
          </FloorButton>
        ))}
      </div>
    </section>
  )
}
