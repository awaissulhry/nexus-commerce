'use client'

import { MapPin, X } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { SuggestField } from '../../../../../lib/suggest-field/SuggestField'
import { Button } from '@nexus/ui/primitives'
import type { StockPlace } from '../api'
import { findPlaces, placeOf } from '../model'
import { useStockWords } from '../../words'

/** At most so many places stand under the box; one more letter finds the rest. */
const SHOWN = 8
/** A house with few places shows them all to press, before a letter is typed. */
const FEW = 12

/** A place by its code: typed, scanned (the scanner ends with Enter) or picked from what fits. View only. */
export function PlaceField({ label, places, place, text, onText, onPlace }: { readonly label: string; readonly places: readonly StockPlace[]; readonly place: StockPlace | null; readonly text: string; readonly onText: (text: string) => void; readonly onPlace: (place: StockPlace | null) => void }) {
  const t = useStockWords()
  const found = findPlaces(places, text)
  if (place) {
    return (
      <Field label={label}>
        <span className="fw-sn-photo">
          <b className="fw-sn-code">{place.code}</b> {place.name !== place.code ? place.name : null}
          <Button size="sm" variant="quiet" aria-label={t('place.another')} onClick={() => onPlace(null)}>
            <X size={12} aria-hidden />
          </Button>
        </span>
      </Field>
    )
  }
  return (
    <div className="fw-bn-ways">
      <Field label={label} hint={places.length > FEW || text ? t('place.hint') : undefined}>
        <SuggestField
          value={text}
          onChange={onText}
          items={found.slice(0, SHOWN).map((entry) => ({ id: entry.id, name: entry.code, desc: [entry.name === entry.code ? null : entry.name, entry.site].filter(Boolean).join(' · ') || undefined, onSelect: () => onPlace(entry) }))}
          note={found.length === 0 ? t('place.none') : found.length > SHOWN ? t('andMore', { count: found.length - SHOWN }) : undefined}
          ariaLabel={label}
          placeholder={t('place.type')}
          leadingIcon={<MapPin size={13} aria-hidden />}
          onEnter={(value) => {
            const exact = placeOf(places, value)
            if (exact) onPlace(exact)
          }}
        />
      </Field>
      {text === '' && places.length <= FEW ? (
        <div className="fw-bn-chips" role="group" aria-label={label}>
          {places.map((entry) => (
            <Button key={entry.id} size="sm" title={[entry.name, entry.site].filter(Boolean).join(' · ')} onClick={() => onPlace(entry)}>
              <span className="fw-sn-code">{entry.code}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
