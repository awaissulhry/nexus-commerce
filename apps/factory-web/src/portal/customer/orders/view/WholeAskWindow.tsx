'use client'

import { useState } from 'react'
import { MapPin, Plus, Truck } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, RadioCard, Spinner } from '@nexus/ui/primitives'
import { DateField, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { DeliverWindow } from '../../../../lib/lines-grid/draft/DeliverWindow'
import type { LineShipTo } from '../../../../lib/order-draft/schema'
import { MAX_NOTE } from '../model'
import { usePageWords } from '../page-words'
import { TYPED_ID, type WholeAskId, type WholeDraft } from '../whole-ask'
import { useOrderWords } from '../words'
import { AskImpact, type AskImpactModel } from './AskImpact'
import { Loading, ReadFailed } from './parts'

/**
 * One ask about the whole order in one small window: another day (sooner or later), or another address (one of the own addresses, or a new
 * one typed here). It goes at the first press; only when something would be lost or cost does a second step say so first. Draws only.
 */
export interface WholeAskModel {
  readonly id: WholeAskId
  readonly number: string
  readonly state: 'loading' | 'error' | 'ready'
  readonly draft: WholeDraft
  readonly step: 'edit' | 'impact'
  readonly impact: AskImpactModel | null
  readonly busy: boolean
  /** Why Send waits, in words; null: it can go. */
  readonly held: string | null
  /** A no of the server, in words. */
  readonly problem: string | null
  readonly today: string
  /** The day the factory promised, and how many days the new one is from it. */
  readonly promise: string | null
  readonly moved: number | null
  readonly addresses: readonly { readonly id: string; readonly label: string }[]
  /** Lines that keep their own address ("2, 5"); null: none. */
  readonly ownLines: string | null
  /** The pieces that have left already. */
  readonly left: number
}
export interface WholeAskActions {
  readonly onDraft?: (draft: WholeDraft) => void
  readonly onSend?: () => void
  readonly onBack?: () => void
  readonly onClose?: () => void
  readonly onRetry?: () => void
}

export const addressLine = (address: Pick<LineShipTo, 'line1' | 'postalCode' | 'city' | 'country'>): string => [address.line1, [address.postalCode, address.city].filter(Boolean).join(' '), address.country].filter(Boolean).join(', ')

export function WholeAskWindow({ model, actions }: { readonly model: WholeAskModel; readonly actions?: WholeAskActions }) {
  const t = usePageWords()
  const words = useOrderWords()
  return (
    <Modal
      open
      sheet
      size="md"
      onClose={() => actions?.onClose?.()}
      closeHeld={model.busy ? words.t('held.busy') : null}
      title={t(`askFactory.${model.id}.title`)}
      subtitle={model.number}
      footer={
        <>
          <Button heldReason={model.busy ? words.t('held.busy') : null} onClick={() => actions?.onBack?.()}>
            {words.t('change.back')}
          </Button>
          <Button variant="primary" heldReason={model.held} onClick={() => actions?.onSend?.()}>
            {model.busy ? <Spinner size={14} /> : null} {words.t('ask.send')}
          </Button>
        </>
      }
    >
      <WholeAskBody model={model} actions={actions} />
    </Modal>
  )
}

export function WholeAskBody({ model, actions }: { readonly model: WholeAskModel; readonly actions?: WholeAskActions | undefined }) {
  const t = usePageWords()
  const { t: order, day, locale } = useOrderWords()
  const [typing, setTyping] = useState(false)
  const { draft } = model
  const put = (part: Partial<WholeDraft>) => actions?.onDraft?.({ ...draft, ...part })
  if (model.state === 'loading') return <Loading rows={2} height={56} />
  if (model.state === 'error') return <ReadFailed title={order('ask.failed')} onRetry={actions?.onRetry} />
  if (model.step === 'impact' && model.impact)
    return (
      <div className="fw-pord-stack">
        <AskImpact model={model.impact} />
        {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      </div>
    )
  return (
    <div className="fw-pord-stack">
      {model.id === 'DAY' ? (
        <Field label={t('wholeAsk.day')} hint={model.promise ? (model.moved === null || model.moved === 0 ? t('wholeAsk.promise', { day: day(model.promise) }) : t(model.moved > 0 ? 'wholeAsk.later' : 'wholeAsk.sooner', { count: Math.abs(model.moved), day: day(model.promise) })) : t('wholeAsk.noPromise')}>
          <DateField value={draft.day} min={model.today} locale={INTL_LOCALE[locale]} onChange={(value) => put({ day: value ?? '' })} />
        </Field>
      ) : (
        <>
          <div className="fw-pord-choices" role="radiogroup" aria-label={t('wholeAsk.where')}>
            {model.addresses.map((address) => (
              <RadioCard key={address.id} name="whole-address" value={address.id} checked={draft.addressId === address.id} onChange={() => put({ addressId: address.id })} title={address.label} />
            ))}
            {draft.typed ? <RadioCard name="whole-address" value={TYPED_ID} checked={draft.addressId === TYPED_ID} onChange={() => put({ addressId: TYPED_ID })} title={draft.typed.name ?? draft.typed.line1} description={addressLine(draft.typed)} /> : null}
          </div>
          <Button size="sm" onClick={() => setTyping(true)}>
            <Plus size={14} aria-hidden /> {t(draft.typed ? 'wholeAsk.typeAgain' : 'wholeAsk.type')}
          </Button>
          {model.ownLines ? (
            <p className="fw-pord-sub">
              <MapPin size={14} aria-hidden /> {t('wholeAsk.ownLines', { lines: model.ownLines })}
            </p>
          ) : null}
          {model.left > 0 ? (
            <p className="fw-pord-sub">
              <Truck size={14} aria-hidden /> {t('wholeAsk.left', { count: model.left })}
            </p>
          ) : null}
          {typing ? (
            <DeliverWindow
              start=""
              purpose={{ title: t('wholeAsk.typeTitle'), only: t('wholeAsk.only'), use: t('wholeAsk.use') }}
              onCancel={() => setTyping(false)}
              onUse={(typed) => {
                setTyping(false)
                put({ typed, addressId: TYPED_ID })
              }}
            />
          ) : null}
        </>
      )}
      <Field label={t('wholeAsk.note')}>
        <Textarea value={draft.note} rows={2} limit={MAX_NOTE} onChange={(event) => put({ note: event.target.value })} />
      </Field>
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
    </div>
  )
}
