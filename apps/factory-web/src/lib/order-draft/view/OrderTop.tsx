'use client'

import { useRef, type ReactNode } from 'react'
import { Paperclip, Mail } from 'lucide-react'
import { partMail } from '../../record-thread/brought-mail/model'
import { Field, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Input, Select, Tag } from '@nexus/ui/primitives'
import { DateField, Textarea } from '../../i18n/ds-parts'
import { fileHeldKey, fileKindOf, NOTE_MAX, SUBJECT_MAX, type HeaderDraft, type HeaderField, type ShipToOption, filesClosedWords } from '../model'
import type { DraftFile, DraftFilePart } from '../schema'
import { useDraftWords } from '../words'
import { ACCEPT, attachPartOf, picturable, type FilesBoxModel } from './files'

/**
 * Session 2 PR 2 (N2; design 1 and 2) — the mail part on top of the lines, the same in both doors, full width: the order's picture, then
 * ONE row of fields. The portal: Subject · To · Wanted for · Your reference · Deliver to (the whole order), under it the message and the
 * attachments as chips. The office: Customer · Subject · Wanted for · Their reference · Deliver to; the message of a customer's draft is
 * on Overview. Every field saves as it is left; only a subject is needed.
 */

/** "For your customer" (the brand's own book): it takes Deliver to's place. */
export interface ForCustomer {
  readonly value: string
  readonly choices: readonly { readonly id: string; readonly name: string }[]
  readonly held: string | null
  readonly said: { readonly tone: 'success' | 'danger'; readonly key: string; readonly params?: Record<string, string> } | null
}

export interface OrderTopModel {
  /** The order's name while nobody typed one: its first product. */
  readonly subjectFrom?: string | null
  readonly header: HeaderDraft
  /** Field → a key of the part's words. */
  readonly headerErrors: Partial<Record<HeaderField, string>>
  readonly today: string
  /** Why nothing can be written now (words), or null. */
  readonly writeHeld: string | null
  readonly shipTo: readonly ShipToOption[]
  /** N22 (session 6): the addresses are hidden from this reader: the field says by whom, nothing is picked or added. */
  readonly shipToHidden?: boolean
  /** The portal: whom the order goes to ("Seed Factory A"); null or absent: not said. */
  readonly to?: string | null
  readonly forCustomer?: ForCustomer | null
  /** The message and the attachments; absent: they are not here (the office: on Overview and Files). */
  readonly letter?: OrderLetterModel | null
}

export interface OrderLetterModel extends Pick<FilesBoxModel, 'files' | 'logos' | 'uploading' | 'open' | 'addHeld' | 'removeHeld' | 'draftName'> {
  /** owr-s2-11 (walk 108): the order's picture file (null: the design of the first line); absent: not said. */
  readonly pictureId?: string | null
}

export interface OrderTopActions {
  readonly onHeader?: (field: HeaderField, value: string) => void
  readonly onHeaderLeave?: (field: HeaderField) => void
  readonly onAddAddress?: () => void
  readonly onForCustomer?: (customerId: string) => void
  readonly onFiles?: (part: DraftFilePart, files: File[]) => void
  /** The office: "They wrote a mail…" — the window that takes the customer's mail, with the file when one was attached. Absent: not offered. */
  readonly onTheirMail?: ((file?: File) => void) | undefined
  readonly onRemoveFile?: (file: DraftFile) => void
  readonly onLogo?: (file: DraftFile, on: boolean) => void
  readonly onUsePicture?: (file: DraftFile) => void
}

/** The Deliver-to list's own door to a new address (never saved as a value). */
const NEW_ADDRESS = 'NEW'

export function OrderTop({ model, actions, picture, customer }: { readonly model: OrderTopModel; readonly actions?: OrderTopActions; /** The order's picture (the host's tile). */ readonly picture?: ReactNode; /** The office: the customer (its picker at the start, its name on a draft). */ readonly customer?: ReactNode }) {
  const { t, door } = useDraftWords()
  const held = model.writeHeld !== null
  const error = (field: HeaderField) => (model.headerErrors[field] ? t(model.headerErrors[field]!) : undefined)
  const chosen = model.shipTo.find((option) => option.id === model.header.shipToAddressId)
  return (
    <section className="fw-ot" aria-label={t('top.label')}>
      {picture ? <div className="fw-ot-pic">{picture}</div> : null}
      <div className={`fw-ot-fields is-${door}`} id="od-date" tabIndex={-1}>
        {customer ? <div className="fw-ot-customer">{customer}</div> : null}
        <Field label={t('mail.subject')} error={error('subject')} hint={model.subjectFrom && !model.header.subject.trim() ? t('window.subjectFrom') : undefined}>
          {/* owr-gh-c-visual-p3 (V13-P23): the window opens on Subject, the one field needed (the DS Modal's `data-autofocus`; a held field
              cannot take it, so the window's first button does). */}
          <Input
            id="od-subject"
            data-autofocus
            value={model.header.subject}
            maxLength={SUBJECT_MAX}
            disabled={held}
            placeholder={model.subjectFrom ?? t('window.subjectPh')}
            autoComplete="off"
            onChange={(event) => actions?.onHeader?.('subject', event.target.value)}
            onBlur={() => actions?.onHeaderLeave?.('subject')}
          />
        </Field>
        {model.to ? (
          <Field label={t('top.to')}>
            <Input value={model.to} readOnly />
          </Field>
        ) : null}
        <Field label={t('window.wanted')} error={error('requestedDate')}>
          <DateField
            whenLeft
            value={model.header.requestedDate}
            min={model.today}
            placeholder={t('window.wantedPh') /* owr-s2-28 (look S2-5): the design's empty date "dd/mm/yyyy", not "not set" */}
            clearable
            disabled={held}
            onChange={(value) => {
              actions?.onHeader?.('requestedDate', value)
              actions?.onHeaderLeave?.('requestedDate')
            }}
          />
        </Field>
        <Field label={t('window.reference')} error={error('customerRef')}>
          <Input value={model.header.customerRef} maxLength={100} disabled={held} placeholder={t('window.referencePh')} onChange={(event) => actions?.onHeader?.('customerRef', event.target.value)} onBlur={() => actions?.onHeaderLeave?.('customerRef')} />
        </Field>
        {model.forCustomer ? (
          // owr-s2-7 step 1 (R5 P3; prototype portal.js:98): the brand's customer this order is for — it takes Deliver to's place.
          <Field label={t('window.forCustomer')} hint={model.forCustomer.said ? t(model.forCustomer.said.key, model.forCustomer.said.params) : undefined}>
            <Select value={model.forCustomer.value} aria-label={t('window.forCustomerAria')} disabled={model.forCustomer.held !== null} title={model.forCustomer.held ?? undefined} onChange={(event) => actions?.onForCustomer?.(event.target.value)}>
              <option value="">—</option>
              {model.forCustomer.choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : model.shipToHidden ? (
          <Field label={t('top.deliver')}>
            <Select id="od-deliver" value="" disabled>
              <option value="">{t('head.shipToHidden')}</option>
            </Select>
          </Field>
        ) : (
          <Field label={t('top.deliver')} error={error('shipToAddressId')} hint={chosen?.state === 'WAITING' ? t('head.shipToWaiting') : chosen?.state === 'ARCHIVED' ? t('head.shipToGone') : undefined}>
            <Select
              id="od-deliver"
              value={model.header.shipToAddressId}
              disabled={held}
              onChange={(event) => {
                if (event.target.value === NEW_ADDRESS) return actions?.onAddAddress?.()
                actions?.onHeader?.('shipToAddressId', event.target.value)
                actions?.onHeaderLeave?.('shipToAddressId')
              }}
            >
              <option value="">{t('head.shipToChoose')}</option>
              {model.shipTo.map((option) => (
                <option key={option.id} value={option.id}>
                  {[option.name, option.line].filter(Boolean).join(' — ')}
                  {option.isDefault ? ` (${t('head.default')})` : option.state === 'WAITING' ? ` (${t('head.waiting')})` : option.state === 'ARCHIVED' ? ` (${t('head.archived')})` : ''}
                </option>
              ))}
              {actions?.onAddAddress ? <option value={NEW_ADDRESS}>{t('window.newAddress')}</option> : null}
            </Select>
          </Field>
        )}
      </div>
      {model.letter ? (
        <div className="fw-ot-letter">
          <Field label={t('window.message')} error={error('note')}>
            <Textarea value={model.header.note} rows={1} honourRows maxLength={NOTE_MAX} disabled={held} placeholder={t('window.messagePh')} onChange={(event) => actions?.onHeader?.('note', event.target.value)} onBlur={() => actions?.onHeaderLeave?.('note')} />
          </Field>
          <Attachments model={model.letter} actions={actions} />
        </div>
      ) : null}
    </section>
  )
}

/** What a file of the order is ("mockup · the picture of the order") and what may be done with it: the menu of its chip. */
export function fileChipOf(file: DraftFile, model: Pick<OrderLetterModel, 'logos' | 'pictureId' | 'removeHeld'>, t: (key: string) => string, actions?: Pick<OrderTopActions, 'onUsePicture' | 'onLogo' | 'onRemoveFile'>): { readonly kind: string; readonly items: MenuItemDef[] } {
  const held = fileHeldKey(file)
  const logo = model.logos?.includes(file.id) ?? false
  const isPicture = !!model.pictureId && model.pictureId === file.id
  const off = model.removeHeld !== null
  const kind = [t(logo ? 'draftPage.files.kind.mockup' : `draftPage.files.kind.${fileKindOf(file)}`), isPicture ? t('mail.isPicture') : null, held ? t(held) : null].filter(Boolean).join(' · ')
  return {
    kind,
    items: [
      { id: 'kind', heading: true, label: kind },
      ...(actions?.onUsePicture && !isPicture && !held && picturable(file) ? [{ id: 'picture', label: t('top.usePicture'), disabled: off, onSelect: () => actions.onUsePicture?.(file) }] : []),
      ...(actions?.onLogo && file.kind !== 'SHEET' ? [{ id: 'logo', label: t('top.isLogo'), checked: logo, disabled: off, onSelect: () => actions.onLogo?.(file, !logo) }] : []),
      ...(actions?.onRemoveFile ? [{ id: 'remove', label: t('top.takeOut'), disabled: off, onSelect: () => actions.onRemoveFile?.(file) }] : []),
    ],
  }
}

/** The order's own files as chips: what each is and what may be done with it is in its menu; Attach adds one. */
function Attachments({ model, actions }: { readonly model: OrderLetterModel; readonly actions?: OrderTopActions }) {
  const { t } = useDraftWords()
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="fw-ot-files" role="group" aria-label={t('mail.attachments')}>
      {model.files.map((file) => {
        const name = file.originalName ?? '—'
        const chip = fileChipOf(file, model, t, actions)
        return (
          <Menu
            key={file.id}
            label={
              <span className="fw-ot-chip">
                <Paperclip size={14} aria-hidden /> <span className="fw-ot-chipname">{name}</span>
              </span>
            }
            triggerProps={{ title: `${name} · ${chip.kind}` }}
            items={chip.items}
          />
        )
      })}
      {model.uploading.map((row) => (
        <Tag key={row.key} tone={row.state === 'failed' ? 'danger' : 'neutral'}>
          {row.name} · {row.state === 'uploading' ? t('draftPage.files.uploading') : t('draftPage.files.failed', { reason: row.failure ?? t('refusal.other') })}
        </Tag>
      ))}
      {model.open ? (
        <>
          <Button size="sm" variant="quiet" heldReason={model.addHeld} onClick={() => input.current?.click()}>
            <Paperclip size={14} aria-hidden /> {t('top.attach')}
          </Button>
          {actions?.onTheirMail ? (
            <Button size="sm" variant="quiet" heldReason={model.addHeld} onClick={() => actions.onTheirMail?.()}>
              <Mail size={14} aria-hidden /> {t('top.theirMail')}
            </Button>
          ) : null}
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept={[...new Set([...ACCEPT.REFERENCE.split(','), ...ACCEPT.SHEET.split(','), ...(actions?.onTheirMail ? ['.eml', '.msg'] : [])])].join(',')}
            aria-label={t('top.attach')}
            onChange={(event) => {
              const list = Array.from(event.target.files ?? [])
              event.target.value = ''
              // A mail is what they wrote, not a file of the order: it opens its own window.
              const { mail, rest } = actions?.onTheirMail ? partMail(list) : { mail: null, rest: list }
              attach(rest, actions?.onFiles)
              if (mail) actions?.onTheirMail?.(mail)
            }}
          />
        </>
      ) : (
        // D14: while uploads from outside are closed — the e-mail way, naming the draft.
        <span className="fw-od-quiet" role="note">
          {filesClosedWords(model.draftName, t)}
        </span>
      )}
    </div>
  )
}

/** Files attached to the order: a sheet of sizes (Excel, CSV) goes up as one, any other file as it is. */
export function attach(files: readonly File[], onFiles: ((part: DraftFilePart, files: File[]) => void) | undefined): void {
  for (const part of ['REFERENCE', 'SHEET'] as const) {
    const list = files.filter((file) => attachPartOf(file.name) === part)
    if (list.length > 0) onFiles?.(part, list)
  }
}
