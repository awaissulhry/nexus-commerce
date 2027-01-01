'use client'

import { pageDayOf } from '../../../../lib/i18n/clock'
import { FileText, MapPin, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { WHEN_NOT_READY, type WhenNotReady } from '@nexus/factory-domain/shipping-packages/rules'
import { Button, FilterChip } from '@nexus/ui/primitives'
import { Field } from '@nexus/ui/components'
import { DateField, Textarea } from '../../../../lib/i18n/ds-parts'
import type { Address, Courier, Transport } from '../api'
import { pieceName, placeLine, placeReady, type Draft, type Picked, shareKey } from '../model'
import type { PackageWords } from '../words'
import { PiecePicture, Pictures } from './parts'

/**
 * The package beside the list (on a phone: the sheet that "Next" opens). It is ready to send after the first tick: the address, the
 * courier and who pays are filled in. What is not ready asks one question; a word and a day stand behind one press.
 */
export interface PackageFormProps {
  readonly words: PackageWords
  readonly picked: Picked
  readonly draft: Draft
  readonly to: Address | null
  readonly seesAddress: boolean
  readonly couriers: readonly string[]
  readonly transport: Transport | null
  /** The customer's own label, chosen and not sent yet. */
  readonly label: File | null
  readonly held: string | null
  readonly busy: boolean
  readonly sendWords: string
  readonly problem: string | null
  readonly onDraft: (next: Draft) => void
  readonly onTakeOut: (key: string) => void
  readonly onPlace: () => void
  readonly onLabel: (file: File | null) => void
  readonly onSend: () => void
}

const LABEL_ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp'

export function PackageForm({ words, picked, draft, to, seesAddress, couriers, transport, label, held, busy, sendWords, problem, onDraft, onTakeOut, onPlace, onLabel, onSend }: PackageFormProps) {
  const { t, day } = words
  const file = useRef<HTMLInputElement>(null)
  // The package it starts from fills the form a moment after it is drawn: its word and its day are shown then too; once open it stays open.
  const says = draft.word !== '' || draft.wantedOn !== null
  const [more, setMore] = useState(says)
  if (says && !more) setMore(true)
  const pick = (courier: Courier) => onDraft({ ...draft, courier })
  const is = (courier: Courier) => draft.courier.kind === courier.kind && (courier.kind !== 'COURIER' || draft.courier.name === courier.name)
  return (
    <div className="fw-ppk-form">
      {picked.pieces === 0 ? (
        <p className="fw-ppk-hint">{t('form.empty')}</p>
      ) : (
        <ul className="fw-ppk-inside">
          {picked.rows.map(({ row, quantity }) => {
            const key = `${row.salesOrderLineId}|${row.sizeKey}|${row.state}|`
            const name = pieceName(t, row.piece)
            return (
              <li key={key}>
                <PiecePicture piece={row.piece} />
                <span>
                  <strong>{name}</strong>
                  <span>
                    {t('pieces', { count: quantity })} · {row.state === 'READY' ? t('page.readyToday') : row.readyOn ? t('form.readyOn', { day: day(row.readyOn) }) : t('page.waitsOpen')}
                  </span>
                </span>
                <Button size="sm" variant="quiet" aria-label={t('form.take', { name })} onClick={() => onTakeOut(key)}>
                  <X size={16} aria-hidden />
                </Button>
              </li>
            )
          })}
          {picked.some.map(({ box, share, quantity }) => {
            const key = shareKey(box.shipmentId, share)
            const name = pieceName(t, share.piece)
            return (
              <li key={key}>
                <PiecePicture piece={share.piece} />
                <span>
                  <strong>{name}</strong>
                  <span>
                    {t('pieces', { count: quantity })} · {t('ready.chipHere', { place: box.placeCity ?? box.placeName })}
                  </span>
                </span>
                <Button size="sm" variant="quiet" aria-label={t('form.take', { name })} onClick={() => onTakeOut(key)}>
                  <X size={16} aria-hidden />
                </Button>
              </li>
            )
          })}
          {picked.boxes.map((box) => {
            const name = [...new Set(box.shares.map((share) => pieceName(t, share.piece)))].join(', ')
            return (
              <li key={box.shipmentId}>
                <Pictures shares={box.shares} />
                <span>
                  <strong>{name}</strong>
                  <span>
                    {t('pieces', { count: box.pieces })} · {t('ready.chipHere', { place: box.placeCity ?? box.placeName })}
                  </span>
                </span>
                <Button size="sm" variant="quiet" aria-label={t('form.take', { name })} onClick={() => onTakeOut(box.shipmentId)}>
                  <X size={16} aria-hidden />
                </Button>
              </li>
            )
          })}
        </ul>
      )}

      <section>
        <h3>
          {t('form.to')}
          {seesAddress && draft.courier.kind !== 'COLLECTS' ? (
            <Button size="sm" variant="link" onClick={onPlace}>
              {t('form.change')}
            </Button>
          ) : null}
        </h3>
        {draft.courier.kind === 'COLLECTS' ? (
          <p className="fw-ppk-hint">{t('form.collects')}</p>
        ) : !seesAddress ? (
          <p className="fw-ppk-hint">{t('form.hidden')}</p>
        ) : to && placeReady(to) ? (
          <p className="fw-ppk-place">
            <MapPin size={16} aria-hidden />
            <span>
              <strong>{to.name}</strong>
              {placeLine(to)}
            </span>
          </p>
        ) : (
          <Button size="md" onClick={onPlace}>
            <MapPin size={16} aria-hidden />
            {t('form.noPlace')}
          </Button>
        )}
      </section>

      <section>
        <h3>{t('form.courier')}</h3>
        <div className="fw-ppk-choices" role="group" aria-label={t('form.courier')}>
          <FilterChip pressed={is({ kind: 'FACTORY_PICKS', name: null })} onClick={() => pick({ kind: 'FACTORY_PICKS', name: null })}>
            {t('form.FACTORY_PICKS')}
          </FilterChip>
          {couriers.map((name) => (
            <FilterChip key={name} pressed={is({ kind: 'COURIER', name })} onClick={() => pick({ kind: 'COURIER', name })}>
              {name}
            </FilterChip>
          ))}
          <FilterChip pressed={is({ kind: 'OWN_LABEL', name: null })} onClick={() => pick({ kind: 'OWN_LABEL', name: null })}>
            <FileText size={14} aria-hidden />
            {t('form.OWN_LABEL')}
          </FilterChip>
          <FilterChip pressed={is({ kind: 'COLLECTS', name: null })} onClick={() => pick({ kind: 'COLLECTS', name: null })}>
            {t('form.COLLECTS')}
          </FilterChip>
        </div>
        {draft.courier.kind === 'OWN_LABEL' ? (
          <div className="fw-ppk-label">
            <input ref={file} type="file" accept={LABEL_ACCEPT} hidden onChange={(event) => onLabel(event.target.files?.[0] ?? null)} />
            {label ? (
              <p>
                {t('form.label', { file: label.name })}
                <Button size="sm" variant="quiet" aria-label={t('form.labelTake')} onClick={() => onLabel(null)}>
                  <X size={16} aria-hidden />
                </Button>
              </p>
            ) : (
              <>
                <Button size="sm" onClick={() => file.current?.click()}>
                  <FileText size={14} aria-hidden />
                  {t('form.labelPick')}
                </Button>
                <p className="fw-ppk-hint">{t('form.labelLater')}</p>
              </>
            )}
          </div>
        ) : null}
      </section>

      {picked.notReady > 0 ? (
        <section>
          <h3>{t('form.notReady', { count: picked.notReady })}</h3>
          <div className="fw-ppk-choices" role="group" aria-label={t('form.notReady', { count: picked.notReady })}>
            {WHEN_NOT_READY.map((choice: WhenNotReady) => (
              <FilterChip key={choice} pressed={draft.whenNotReady === choice} onClick={() => onDraft({ ...draft, whenNotReady: choice })}>
                {t(`form.${choice}`)}
              </FilterChip>
            ))}
          </div>
        </section>
      ) : null}

      <section>
        {more ? (
          <>
            <Field label={t('form.word')}>
              <Textarea value={draft.word} maxLength={500} rows={2} onChange={(event) => onDraft({ ...draft, word: event.target.value })} />
            </Field>
            <Field label={t('form.day')}>
              <DateField value={draft.wantedOn ?? ''} min={pageDayOf(new Date())} placeholder={t('form.dayAny')} ariaLabel={t('form.day')} onChange={(value) => onDraft({ ...draft, wantedOn: value === '' ? null : value })} />
            </Field>
          </>
        ) : (
          <Button size="sm" variant="link" onClick={() => setMore(true)}>
            {t('form.more')}
          </Button>
        )}
      </section>

      <footer>
        <TransportLine words={words} transport={transport} courier={draft.courier} picked={picked.pieces > 0} />
        {problem ? (
          <p className="fw-ppk-problem" role="alert">
            {problem}
          </p>
        ) : null}
        <Button variant="primary" size="lg" heldReason={held} disabled={busy} onClick={onSend}>
          {sendWords}
        </Button>
        <p className="fw-ppk-hint">{t('form.foot')}</p>
      </footer>
    </div>
  )
}

/** Who pays the transport and how much, before it is sent. A person who sees no price reads "as agreed". */
function TransportLine({ words, transport, courier, picked }: { readonly words: PackageWords; readonly transport: Transport | null; readonly courier: Courier; readonly picked: boolean }) {
  const { t, price } = words
  if (!picked) return null
  if (transport === null) return <p className="fw-ppk-transport is-reading">{t('price.reading')}</p>
  if (!transport.decided) return <p className="fw-ppk-transport">{t('price.open')}</p>
  if (transport.payer === 'FACTORY') return <p className="fw-ppk-transport">{t('price.factory')}</p>
  if (transport.payer === 'CUSTOMER_ACCOUNT') return <p className="fw-ppk-transport">{courier.kind === 'COURIER' && courier.name ? t('price.account', { courier: courier.name }) : t('price.accountOwn')}</p>
  if (transport.price === undefined) return <p className="fw-ppk-transport">{t('price.agreed')}</p>
  if (transport.price === null) return <p className="fw-ppk-transport">{t('price.unknown')}</p>
  return (
    <p className="fw-ppk-transport">
      {t('price.you')} <strong>{price(transport)}</strong>
    </p>
  )
}
