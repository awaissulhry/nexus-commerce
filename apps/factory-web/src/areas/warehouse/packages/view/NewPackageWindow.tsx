'use client'

import { Fragment, useState } from 'react'
import { Check, MapPin, Package, Plus } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, RadioCard, Select, Skeleton } from '@nexus/ui/primitives'
import { DateField, Modal } from '../../../../lib/i18n/ds-parts'
import type { OfficeAddress, OfficePieces } from '../api'
import { boxKeyOf, countOf, NO_PLACE, pickSome, pieceName, placeReady, rowKeyOf, rowsFound, tickBox, type NewDraft } from '../model'
import { placeWords, type OfficeWords } from '../words'
import { PiecePicture } from './PackageCard'
import { AddressFields, CourierPick, WindowPart } from './windows'

/** "New package…": the customer called or wrote. The customer, the pieces, the address and the courier in one window; it is confirmed at once. */

export interface Customer {
  readonly partyId: string
  readonly companyId: string
  readonly name: string
}
/** An address the app knows for this customer. */
export interface Known {
  readonly id: string
  readonly from: 'last' | 'own'
  readonly to: OfficeAddress
}

export function NewPackageWindow({
  words,
  customers,
  customer,
  pieces,
  known,
  failed,
  draft,
  busy,
  problem,
  onCustomer,
  onDraft,
  onMake,
  onClose,
}: {
  readonly words: OfficeWords
  readonly customers: readonly Customer[]
  readonly customer: Customer | null
  /** null: not read yet. */
  readonly pieces: OfficePieces | null
  readonly known: readonly Known[]
  readonly failed: boolean
  readonly draft: NewDraft
  readonly busy: boolean
  readonly problem: string | null
  readonly onCustomer: (partyId: string) => void
  readonly onDraft: (draft: NewDraft) => void
  readonly onMake: () => void
  readonly onClose: () => void
}) {
  const { t, day } = words
  const [query, setQuery] = useState('')
  const [typing, setTyping] = useState(false)
  const count = pieces ? countOf(draft, pieces) : 0
  const rows = pieces ? rowsFound(pieces, query) : []
  const collects = draft.courier.kind === 'COLLECTS'
  const typed = typing || (pieces !== null && known.length === 0)
  const held = busy ? t('held.busy') : !customer ? t('held.customer') : count === 0 ? t('held.pieces') : !collects && !placeReady(draft.to) ? t('held.place') : null
  const pick = (key: string, many: number) => {
    const picks = Object.fromEntries(Object.entries(draft.picks).filter(([entry]) => entry !== key))
    onDraft({ ...draft, picks: many > 0 ? { ...picks, [key]: many } : picks })
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={Package}
      title={t('new.title')}
      subtitle={t('new.sub')}
      footer={
        <>
          <Button onClick={onClose}>{t('act.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={onMake}>
            <Check size={14} aria-hidden /> {t('new.make', { count })}
          </Button>
        </>
      }
    >
      <div className="fw-opk-form">
        {problem ? <Banner tone="danger" title={problem} /> : null}
        <Field label={t('new.customer')} required>
          <Select value={customer?.partyId ?? ''} onChange={(event) => onCustomer(event.target.value)}>
            <option value="">{t('new.customerPick')}</option>
            {customers.map((entry) => (
              <option key={entry.partyId} value={entry.partyId}>
                {entry.name}
              </option>
            ))}
          </Select>
        </Field>
        {customer && failed ? <Banner tone="danger" title={t('error.any')} /> : null}
        {customer && !pieces && !failed ? <Skeleton height={160} /> : null}
        {customer && pieces ? (
          <>
            {pieces.rows.length + pieces.boxes.length === 0 ? (
              <EmptyState title={t('new.none')} />
            ) : (
              <>
                <Input aria-label={t('new.find')} placeholder={t('new.find')} value={query} onChange={(event) => setQuery(event.target.value)} />
                <ul className="fw-opk-list is-pick">
                  {rows.map((row) => {
                    const key = rowKeyOf(row.piece)
                    const free = row.ready + row.soon
                    const many = draft.picks[key] ?? 0
                    const name = pieceName(row.piece)
                    return (
                      <li key={key}>
                        <Checkbox checked={many > 0} aria-label={name} onChange={() => pick(key, many > 0 ? 0 : row.ready > 0 ? row.ready : free)} />
                        <PiecePicture piece={row.piece} />
                        <span>
                          <strong>{name}</strong>
                          <span>{[row.piece.order.number, row.ready > 0 ? t('new.ready', { count: row.ready }) : null, row.soon > 0 ? (row.readyOn ? t('new.soon', { count: row.soon, day: day(row.readyOn) }) : t('new.soonOpen', { count: row.soon })) : null].filter(Boolean).join(' · ')}</span>
                        </span>
                        {many > 0 && free > 1 ? <Input type="number" inputMode="numeric" min={1} max={free} aria-label={t('new.many', { piece: name })} value={many} onChange={(event) => pick(key, Math.max(1, Math.min(free, Math.trunc(Number(event.target.value) || 1))))} /> : null}
                      </li>
                    )
                  })}
                  {pieces.boxes.map((box) => (
                    <Fragment key={box.shipmentId}>
                      <li>
                        <Checkbox checked={draft.boxes.includes(box.shipmentId)} disabled={!box.whole} aria-label={t('new.box', { place: box.placeName })} onChange={() => onDraft(tickBox(draft, box.shipmentId))} />
                        <PiecePicture piece={box.shares[0]?.piece ?? { picture: null }} />
                        <span>
                          <strong>{t('new.box', { place: box.placeName })}</strong>
                          <span>{box.inPackage ? t('new.boxTaken', { seq: box.inPackage.seq ?? '' }) : box.whole ? t('new.boxPieces', { count: box.shares.reduce((sum, share) => sum + share.quantity, 0) }) : t('new.boxPart')}</span>
                        </span>
                      </li>
                      {box.inPackage
                        ? null
                        : box.shares
                            .filter((share) => share.free > 0)
                            .map((share) => {
                              const name = pieceName(share.piece)
                              const many = draft.some[boxKeyOf(box.shipmentId, share.piece)] ?? 0
                              const put = (next: number) => onDraft(pickSome(draft, box.shipmentId, share.piece, next))
                              return (
                                <li key={boxKeyOf(box.shipmentId, share.piece)} className="is-single">
                                  <Checkbox checked={many > 0} aria-label={name} onChange={() => put(many > 0 ? 0 : share.free)} />
                                  <PiecePicture piece={share.piece} />
                                  <span>
                                    <strong>{name}</strong>
                                    <span>{[share.piece.order.number, t('new.there', { count: share.free })].join(' · ')}</span>
                                  </span>
                                  {many > 0 && share.free > 1 ? <Input type="number" inputMode="numeric" min={1} max={share.free} aria-label={t('new.many', { piece: name })} value={many} onChange={(event) => put(Math.max(1, Math.min(share.free, Math.trunc(Number(event.target.value) || 1))))} /> : null}
                                </li>
                              )
                            })}
                    </Fragment>
                  ))}
                </ul>
              </>
            )}
            <WindowPart title={t('new.courier')}>
              <CourierPick words={words} courier={draft.courier} couriers={pieces.couriers} onPick={(courier) => onDraft({ ...draft, courier })} />
            </WindowPart>
            {collects ? null : (
              <WindowPart title={t('new.to')}>
                {known.length > 0 ? (
                  <div className="fw-opk-reasons" role="radiogroup" aria-label={t('new.to')}>
                    {known.map((place) => (
                      <RadioCard key={place.id} name="new-to" selected={!typed && draft.to === place.to} checked={!typed && draft.to === place.to} onChange={() => (setTyping(false), onDraft({ ...draft, to: place.to }))} title={place.to.name} description={`${placeWords(place.to)} · ${t(`new.${place.from}`)}`} leading={<MapPin size={16} aria-hidden />} />
                    ))}
                    <RadioCard name="new-to" selected={typed} checked={typed} onChange={() => (setTyping(true), onDraft({ ...draft, to: { ...NO_PLACE, name: customer.name } }))} title={t('new.typed')} leading={<Plus size={16} aria-hidden />} />
                  </div>
                ) : null}
                {typed ? <AddressFields words={words} to={draft.to ?? NO_PLACE} onChange={(to) => onDraft({ ...draft, to })} /> : null}
              </WindowPart>
            )}
            <Field label={t('new.day')}>
              <DateField value={draft.wantedOn ?? ''} min={new Date().toISOString().slice(0, 10)} placeholder={t('change.leavesAny')} ariaLabel={t('new.day')} clearable onChange={(value) => onDraft({ ...draft, wantedOn: value === '' ? null : value })} />
            </Field>
          </>
        ) : null}
      </div>
    </Modal>
  )
}
