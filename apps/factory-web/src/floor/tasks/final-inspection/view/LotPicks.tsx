'use client'

import { Check, Package } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../basket/model'
import { allTaken, type LotPick } from '../model'

/** Which baskets this inspection looks at: one tap puts one in or out. Only these go on when it passes. */
export function LotPicks({ picks, picked, onPick }: { readonly picks: readonly LotPick[]; readonly picked: ReadonlySet<string>; readonly onPick: (id: string) => void }) {
  const t = useT('floor-final')
  const fw = useFloorWords('floor-final')
  // Read, and nothing is there: said before anybody opens an inspection that releases nothing.
  if (picks.length === 0)
    return (
      <p className="fw-final-looks" role="note">
        <Package aria-hidden="true" />
        <span>{t('picks.none')}</span>
      </p>
    )
  return (
    <section className="fw-floor-stack" aria-labelledby="fw-final-picks">
      <h3 id="fw-final-picks" className="fw-floor-subtitle">
        {fw('picks.title')}
      </h3>
      <p className="fw-floor-muted">{t(allTaken(picks) ? 'picks.allTaken' : 'picks.lead')}</p>
      <div className="fw-final-picks" role="group" aria-labelledby="fw-final-picks">
        {picks.map((pick) => (
          <FloorButton key={pick.id} size="lg" variant={picked.has(pick.id) ? 'primary' : 'secondary'} icon={picked.has(pick.id) ? <Check /> : <Package />} aria-pressed={picked.has(pick.id)} heldReason={pick.open ? t('picks.taken') : null} onClick={() => onPick(pick.id)}>
            {pick.code === null ? (
              t('picks.past', { count: pick.garments })
            ) : (
              <span className="fw-final-pick">
                <bdi>{basketNameOf(pick.code)}</bdi>
                <span>
                  {t('picks.garments', { count: pick.garments })}
                  {pick.open ? ` · ${t('picks.open')}` : ''}
                </span>
              </span>
            )}
          </FloorButton>
        ))}
      </div>
    </section>
  )
}

/** Under the head of an open inspection: whose garments these are. */
export function LooksAt({ baskets }: { readonly baskets: readonly { readonly bundleId: string; readonly code: string | null; readonly garments: number }[] | undefined }) {
  const t = useT('floor-final')
  if (!baskets || baskets.length === 0) return null
  return (
    <p className="fw-final-looks">
      <Package aria-hidden="true" />
      <span>
        {t('picks.looks')} <bdi>{baskets.map((basket) => `${basket.code ? basketNameOf(basket.code) : '–'} (${basket.garments})`).join(', ')}</bdi>
      </span>
    </p>
  )
}
