'use client'

import { Check, ChevronRight, MapPin, Plus, Search } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { Button, Input } from '@nexus/ui/primitives'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import type { Address } from '../api'
import { NO_PLACE, orderName, placeLine, placeReady, placesFound, samePlace, type KnownPlace } from '../model'
import type { PackageWords } from '../words'

/** "Where does it go?": one press takes an address the app knows; a new one is typed here and goes along with this package only. */
export function PlaceWindow({ words, places, now, bookHref, onPick, onClose }: { readonly words: PackageWords; readonly places: readonly KnownPlace[]; /** Where it goes now. */ readonly now: Address | null; /** The brand's own customers wait for its yes to the agreement on personal data: where that is said. */ readonly bookHref: string | null; readonly onPick: (to: Address) => void; readonly onClose: () => void }) {
  const { t } = words
  const [typed, setTyped] = useState<Address | null>(places.length === 0 ? { ...NO_PLACE } : null)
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
          {/* No place is known, so no list says why. */}
          {places.length === 0 ? <BookShut {...{ words, bookHref }} /> : null}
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
        <PlaceList {...{ words, places, now, bookHref, onPick }} onNew={() => setTyped({ ...NO_PLACE })} />
      )}
    </Modal>
  )
}

/** Why the brand's own customers are not in the list, and where it says yes. */
const BookShut = ({ words: { t }, bookHref }: { readonly words: PackageWords; readonly bookHref: string | null }) =>
  bookHref ? (
    <Banner tone="info" title={t('place.bookShut')}>
      <Link href={bookHref}>{t('place.bookOpen')}</Link>
    </Banner>
  ) : null

/** The places to pick from, each a whole button; the one it goes to now is marked. */
export function PlaceList({ words, places, now, bookHref, onPick, onNew }: { readonly words: PackageWords; readonly places: readonly KnownPlace[]; readonly now: Address | null; readonly bookHref: string | null; readonly onPick: (to: Address) => void; readonly onNew: () => void }) {
  const { t } = words
  const [query, setQuery] = useState('')
  const found = placesFound(places, query)
  const from = (place: KnownPlace): string =>
    place.from === 'ORDER' && place.order ? t('place.fromOrder', { order: orderName(t, place.order) }) : t(place.from === 'OWN' ? 'place.own' : place.from === 'LAST' ? 'place.lastTime' : 'place.customer')
  return (
    <div className="fw-ppk-places">
      {places.length > 1 ? <Input type="search" value={query} placeholder={t('place.find')} aria-label={t('place.find')} leadingIcon={<Search size={16} aria-hidden />} onChange={(event) => setQuery(event.target.value)} /> : null}
      <BookShut {...{ words, bookHref }} />
      {found.length === 0 ? <EmptyState title={t('place.none')} /> : null}
      <ul>
        {found.map((place) => (
          <li key={place.id}>
            <button type="button" aria-current={now !== null && samePlace(now, place.to) ? 'true' : undefined} onClick={() => onPick(place.to)}>
              <MapPin size={16} aria-hidden />
              <span>
                <strong>{place.to.name}</strong>
                <span>
                  {placeLine(place.to)} · {from(place)}
                </span>
              </span>
              {now !== null && samePlace(now, place.to) ? <Check size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      <Button onClick={onNew}>
        <Plus size={16} aria-hidden />
        {t('place.new')}
      </Button>
    </div>
  )
}
