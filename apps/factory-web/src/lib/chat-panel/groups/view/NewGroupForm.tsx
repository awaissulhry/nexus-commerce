'use client'

import { useEffect, useRef } from 'react'
import { Check, Lock } from 'lucide-react'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import type { Face } from '../../model'
import { firstNameOf } from '../../profile/model'
import { FaceTile } from '../../profile/view/FaceTile'
import { CHAT_GROUPS_NS, GROUP_NAME_MAX, type CustomerOption } from '../model'
import type { ChatDoor } from '../../door'
import '../groups.css'

/**
 * owr-s1-6 step 6.1 — the NEW GROUP form under the list head (prototype chat.js:108-113, css v2.css:503, :695-697; walk 22; look rows r14
 * r15): office first the Customer select (aria "Customer"), then ONE row: the name field (placeholder "The name of the group. For
 * example: samples for 2027", aria "The name of the group", up to 60) + "Start" (primary, small; Enter starts) · "Who is in it?" · the
 * person chips (face 22 · first name · ✓ when picked; 30 high, radius 15; picked = primary-soft + primary border; the reader is in by
 * itself and never listed) · "No people for this customer yet." · the lock note. A refusal stands under the form in the screen's words.
 */

export interface NewGroupFormModel {
  readonly door: ChatDoor
  /** Office: the customers (null while read, 'failed' when the read failed); the portal: never shown. */
  readonly customers: readonly CustomerOption[] | null | 'failed'
  readonly partyId: string | null
  readonly name: string
  /** The chips (the pick list minus the reader and hidden faces); null while read; 'failed' when the read failed. */
  readonly chips: readonly Face[] | null | 'failed'
  /** false: the reader starts the group alone (owr-s1-c5, a customer person who is not the buyer) — no "Who is in it?", no chips, no
   * note (P chat.js:110). Absent: true. */
  readonly pickPeople?: boolean
  readonly picks: readonly string[]
  /** Why Start cannot run now (a words key), or null. */
  readonly held: string | null
  /** The last refusal (a words key), or null. */
  readonly refusal: string | null
}

export interface NewGroupFormActions {
  readonly onCustomer?: (partyId: string) => void
  readonly onName?: (name: string) => void
  readonly onToggle?: (userId: string) => void
  readonly onStart?: () => void
}

export function NewGroupFormView({ model, actions = {} }: { readonly model: NewGroupFormModel; readonly actions?: NewGroupFormActions }) {
  const t = useT(CHAT_GROUPS_NS)
  const field = useRef<HTMLInputElement | null>(null)
  const { door } = model
  const form = door === 'portal' ? 'portal' : 'office'
  // The form opens: the focus goes to the name (the Customer select is one Shift+Tab before it on the office).
  useEffect(() => {
    field.current?.focus()
  }, [])

  return (
    <div className="fw-cpg-form" role="group" aria-label={t('groups.new')} data-new-group-form="">
      {door === 'office' ? (
        model.customers === null ? (
          <p className="fw-cpg-quiet" role="status">
            {t('groups.readingCustomers')}
          </p>
        ) : model.customers === 'failed' ? (
          <p className="fw-cpg-quiet is-bad" role="alert">
            {t('groups.customersFailed')}
          </p>
        ) : model.customers.length === 0 ? (
          <p className="fw-cpg-quiet">{t('groups.noCustomers')}</p>
        ) : (
          <Select size="sm" aria-label={t('groups.customer')} value={model.partyId ?? ''} onChange={(event) => actions.onCustomer?.(event.currentTarget.value)}>
            {model.customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        )
      ) : null}

      <div className="fw-cpg-row">
        <Input
          ref={field}
          size="sm"
          value={model.name}
          maxLength={GROUP_NAME_MAX}
          placeholder={t('groups.namePh')}
          aria-label={t('groups.name')}
          onChange={(event) => actions.onName?.(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              actions.onStart?.()
            }
          }}
        />
        <Button size="sm" variant="primary" heldReason={model.held ? t(model.held) : null} onClick={() => actions.onStart?.()}>
          {t(`groups.${form}.start`)}
        </Button>
      </div>

      {model.pickPeople === false ? null : (
        <>
          <p className="fw-cpg-who" id="fw-cpg-who">
            {t('groups.who')}
          </p>
          {model.chips === null ? (
            <p className="fw-cpg-quiet" role="status">
              {t('groups.readingPeople')}
            </p>
          ) : model.chips === 'failed' ? (
            <p className="fw-cpg-quiet is-bad" role="alert">
              {t('groups.peopleFailed')}
            </p>
          ) : model.chips.length === 0 ? (
            <p className="fw-cpg-quiet">{t('groups.nobody')}</p>
          ) : (
            <div className="fw-cpg-chips" role="group" aria-labelledby="fw-cpg-who">
              {model.chips.map((face) => {
                const picked = face.userId !== null && model.picks.includes(face.userId)
                const name = face.name ?? ''
                return (
                  <button key={face.key} type="button" className="fw-cpg-chip" aria-pressed={picked} title={name} onClick={() => face.userId && actions.onToggle?.(face.userId)}>
                    <FaceTile face={face} px={22} />
                    <span>{firstNameOf(name)}</span>
                    {picked ? <Check size={12} aria-hidden /> : null}
                  </button>
                )
              })}
            </div>
          )}
          <p className="fw-cpg-note">
            <Lock size={13} aria-hidden />
            <span>{t(door === 'portal' ? 'groups.pickPortal' : 'groups.pickOffice')}</span>
          </p>
        </>
      )}
      {model.refusal ? (
        <p className="fw-cpg-quiet is-bad" role="alert">
          {t(model.refusal)}
        </p>
      ) : null}
    </div>
  )
}
