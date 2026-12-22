'use client'

import { MapPin, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button, Input } from '@nexus/ui/primitives'
import { EmptyState, Field } from '@nexus/ui/components'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import type { Address } from '../api'
import { NO_PLACE, orderName, placeLine, placeReady, placesFound, type KnownPlace } from '../model'
import type { PackageWords } from '../words'

/** "Where does it go?": one press takes an address the app knows; a new one is typed here and goes along with this package only. */
export function PlaceWindow({ words, places, onPick, onClose }: { readonly words: PackageWords; readonly places: readonly KnownPlace[]; readonly onPick: (to: Address) => void; readonly onClose: () => void }) {
  const { t } = words
  const [query, setQuery] = useState('')
  const [typed, setTyped] = useState<Address | null>(places.length === 0 ? { ...NO_PLACE } : null)
  const found = placesFound(places, query)
  const from = (place: KnownPlace): string =>
    place.from === 'ORDER' && place.order ? t('place.fromOrder', { order: orderName(t, place.order) }) : t(place.from === 'OWN' ? 'place.own' : place.from === 'LAST' ? 'place.lastTime' : 'place.customer')
  const set = (field: 'name' | 'lines' | 'postcode' | 'city' | 'country' | 'phone') => (event: { target: { value: string } }) => {
    const { value } = event.target
    setTyped((current) => ({ ...(current ?? NO_PLACE), [field]: value === '' && field !== 'name' && field !== 'lines' && field !== 'city' ? null : field === 'country' ? value.toUpperCase().slice(0, 2) : value }))
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('place.title')}
      size="md"
      footer={
        typed ? (
          <>
            {places.length > 0 ? <Button onClick={() => setTyped(null)}>{t('place.back')}</Button> : null}
            <Button variant="primary" heldReason={placeReady(typed) ? null : t('place.need')} onClick={() => onPick(typed)}>
              {t('place.use')}
            </Button>
          </>
        ) : undefined
      }
    >
      {typed ? (
        <div className="fw-ppk-typed">
          <Field label={t('place.name')}>
            <Input value={typed.name} maxLength={120} autoComplete="name" autoFocus onChange={set('name')} />
          </Field>
          <Field label={t('place.lines')}>
            <Textarea value={typed.lines} maxLength={300} rows={2} autoComplete="street-address" onChange={set('lines')} />
          </Field>
          <Field label={t('place.postcode')}>
            <Input value={typed.postcode ?? ''} maxLength={20} autoComplete="postal-code" onChange={set('postcode')} />
          </Field>
          <Field label={t('place.city')}>
            <Input value={typed.city} maxLength={100} autoComplete="address-level2" onChange={set('city')} />
          </Field>
          <Field label={t('place.country')}>
            <Input value={typed.country ?? ''} maxLength={2} autoComplete="country" onChange={set('country')} />
          </Field>
          <Field label={t('place.phone')}>
            <Input type="tel" value={typed.phone ?? ''} maxLength={40} autoComplete="tel" onChange={set('phone')} />
          </Field>
        </div>
      ) : (
        <div className="fw-ppk-places">
          {places.length > 5 ? <Input type="search" value={query} placeholder={t('place.find')} aria-label={t('place.find')} leadingIcon={<Search size={16} aria-hidden />} onChange={(event) => setQuery(event.target.value)} /> : null}
          {found.length === 0 ? <EmptyState title={t('place.none')} /> : null}
          <ul>
            {found.map((place) => (
              <li key={place.id}>
                <button type="button" onClick={() => onPick(place.to)}>
                  <MapPin size={16} aria-hidden />
                  <span>
                    <strong>{place.to.name}</strong>
                    <span>
                      {placeLine(place.to)} · {from(place)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Button onClick={() => setTyped({ ...NO_PLACE })}>
            <Plus size={16} aria-hidden />
            {t('place.new')}
          </Button>
        </div>
      )}
    </Modal>
  )
}
