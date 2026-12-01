'use client'

import { useId } from 'react'
import { Check, Paperclip, Tag as TagIcon } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { FilterChip, Input, Select } from '@nexus/ui/primitives'
import { WindowShell } from '../../../window-shell/view/WindowShell'
import { orderTitleWith } from '../../../order-cells/order-title' // owr-s2-39a step 1: the ONE "<number> · <subject>" rule
import { useLocale, useT } from '../../../i18n/provider'
import { sizeWords } from '../../popups/view/FileViewer'
import type { FileAudience } from '../../../../record-panels/model'
import { ADD_NAME_MAX, addAudiencesOf, addGroupOf, addGroupsOf, addHeldOf, placeForGroup, placesOfGroup, type AddGroup, type UploadAsk, type UploadPlace } from '../model'
import './files-tab.css'

const FILES_VIEW_NS = 'record-thread-files-view'

/** The window's doors (the container's: use-file-upload through use-order-files). */
export interface AddFileWindowActions {
  readonly onChange?: (change: Partial<Pick<UploadAsk, 'audience' | 'priced' | 'place' | 'name'>>) => void
  /** "The file": the chosen file replaces the one before (one file, as the design). */
  readonly onPick?: (files: File[]) => void
  readonly onConfirm?: () => void
  readonly onCancel?: () => void
}

/**
 * owr-s2-13 (M-59 / M-62, walks 59 and 62; prototype files.js `fileModal('fadd')`) — the order's "Add a file" window, the design's face
 * over the SAME upload as before (use-file-upload: announce, the bytes to the store, confirm): its paperclip tile · "<number> · <subject>"
 * · The file · Its name (filled with the file's name; the extension stays) · Where it belongs (the design's chips: Order & thread · Lines
 * & mockups · Production · Quality · Shipments (owr-s2-16, the read's places) — a group with more than one place asks which one) · Who can see it (chips: Office only · the customer, for who
 * may share) or "Office only. The owner shares a file with the customer." · Prices: "This file has prices" (only for a reader who sees
 * prices) · Cancel · ✓ Add the file. "Upload for this ask": the ask's words on the second line, "Only the office sees this file.", Upload.
 * The design's window: 520 × 460 (the frame is the factory window's). Draws its model; fetches nothing.
 */
export function AddFileWindow({ ask, party, busy, number, subject = null, seesPrices = true, actions }: { ask: UploadAsk; party: { readonly name: string } | null; busy: boolean; number: string; subject?: string | null; seesPrices?: boolean; actions?: AddFileWindowActions }) {
  const t = useT(FILES_VIEW_NS)
  const priced = useT('record-files')
  const askWords = useT('file-asks')
  const locale = useLocale()
  const whereId = useId()
  const whoId = useId()
  const pricesId = useId()
  const forAsk = ask.forAsk ?? null
  const places = ask.places ?? []
  const groups = forAsk ? [] : addGroupsOf(places)
  const current = places.find((place) => place.key === ask.place) ?? places[0] ?? null
  const group: AddGroup | null = current ? addGroupOf(current) : null
  const choices = group ? placesOfGroup(places, group) : []
  const audiences = addAudiencesOf(ask.audiences, party)
  const held = addHeldOf(ask, busy)
  // owr-s2-16: a work order, an inspection or a shipment by its own label (the read's words).
  const placeWords = (place: UploadPlace) => (place.kind === 'workOrder' || place.kind === 'quality' || place.kind === 'shipment' ? (place.what ?? '') : place.what ? t('upload.place.lineOf', { seq: place.seq ?? 0, what: place.what }) : t('upload.place.line', { seq: place.seq ?? 0 }))
  const whichWords: Readonly<Record<AddGroup, string>> = { order: t('add.whichLine'), lines: t('add.whichLine'), production: t('add.whichWorkOrder'), quality: t('add.whichInspection'), shipments: t('add.whichShipment') }
  const audienceWords = (audience: FileAudience) => (audience === 'PARTNER' ? (party?.name ?? '') : t(`add.audience.${audience}`))
  const title = forAsk ? t('add.titleAsk') : t('add.title')
  // owr-s2-39a step 1 (look round 7 M-59 "No-subject"; P/files.js fadd `${num} · ${esc(o.subject)}` + rec.js:80): "SEED-SO-W39-02 · New order".
  const subtitle = forAsk ? (forAsk.words ?? askWords('upload.asksPriced', { name: forAsk.by })) : orderTitleWith(number, subject, t('add.newOrder'))
  return (
    <WindowShell
      open
      onClose={() => actions?.onCancel?.()}
      icon={Paperclip}
      tone="blue"
      title={title}
      subtitle={subtitle}
      size="md"
      width={520} /* owr-s1-14 (owr-b-18; prototype files.js:45 `.modal.paymodal`): Add a file / Upload for this ask, 520 px */
      closeHeld={busy ? t('upload.busy') : null}
      act={{ words: forAsk ? t('add.goAsk') : t('add.go'), icon: <Check size={15} aria-hidden />, onAct: () => actions?.onConfirm?.(), held: held ? (held.ns === 'priced' ? priced(held.key) : t(held.key)) : null, busy }}
    >
      <div className="fw-of-add">
        <Field label={t('add.file')}>
          <Input
            type="file"
            aria-label={t('add.pick')}
            disabled={busy}
            onChange={(event) => {
              const list = Array.from(event.target.files ?? [])
              if (list.length > 0) actions?.onPick?.(list)
            }}
          />
        </Field>
        {ask.files.length > 1 ? (
          // Files dropped on Files go together: each keeps its own name (the design's window holds one).
          <div className="fw-of-add-f">
            <ul className="fw-of-add-files">
              {ask.files.map((file, index) => (
                <li key={`${index}:${file.name}`}>
                  {file.name} <span className="fw-rtv-muted">{sizeWords(file.sizeBytes, locale)}</span>
                </li>
              ))}
            </ul>
            <p className="fw-of-add-quiet">{t('add.several', { count: ask.files.length })}</p>
          </div>
        ) : (
          // owr-s2-42 (item 8, look round 8 M-59 Add a file; P/app.js:70: a new window focuses its first `[data-in]`, a file skipped —
          // P/files.js:58 `fname`): "Its name" takes the focus on open, as W-14f's first box.
          <Field label={t('add.name')}>
            <Input value={ask.name ?? ''} maxLength={ADD_NAME_MAX} placeholder={t('add.namePh')} disabled={busy} data-autofocus onChange={(event) => actions?.onChange?.({ name: event.target.value })} />
          </Field>
        )}
        {groups.length > 0 ? (
          <div className="fw-of-add-f">
            <span className="nds-field-lbl" id={whereId}>
              {t('add.where')}
            </span>
            <div className="fw-of-add-chips" role="group" aria-labelledby={whereId}>
              {groups.map((one) => (
                <FilterChip key={one} size="md" pressed={group === one} disabled={busy} onClick={() => {
                  const key = placeForGroup(places, one, ask.place)
                  if (key) actions?.onChange?.({ place: key })
                }}>
                  {t(`add.group.${one}`)}
                </FilterChip>
              ))}
            </div>
          </div>
        ) : null}
        {!forAsk && choices.length > 1 ? (
          <Field label={group ? whichWords[group] : t('add.whichLine')}>
            <Select value={current?.key ?? ''} disabled={busy} onChange={(event) => actions?.onChange?.({ place: event.target.value })}>
              {choices.map((place) => (
                <option key={place.key} value={place.key}>
                  {placeWords(place)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {forAsk ? (
          <p className="fw-of-add-quiet">{t('add.askOffice')}</p>
        ) : audiences.length > 1 ? (
          <div className="fw-of-add-f">
            <span className="nds-field-lbl" id={whoId}>
              {t('add.who')}
            </span>
            <div className="fw-of-add-chips" role="group" aria-labelledby={whoId}>
              {audiences.map((audience) => (
                <FilterChip key={audience} size="md" pressed={ask.audience === audience} disabled={busy} onClick={() => actions?.onChange?.({ audience: audience as UploadAsk['audience'] })}>
                  {audienceWords(audience)}
                </FilterChip>
              ))}
            </div>
          </div>
        ) : (
          <p className="fw-of-add-quiet">{t('add.ownerShares')}</p>
        )}
        {!forAsk && seesPrices ? (
          <div className="fw-of-add-f">
            <span className="nds-field-lbl" id={pricesId}>
              {t('add.prices')}
            </span>
            <div className="fw-of-add-chips" role="group" aria-labelledby={pricesId}>
              <FilterChip size="md" pressed={!!ask.priced} disabled={busy} onClick={() => actions?.onChange?.({ priced: !ask.priced })}>
                <span className="fw-of-add-chip">
                  {ask.priced ? <Check size={14} aria-hidden /> : <TagIcon size={14} aria-hidden />} {t('add.priced')}
                </span>
              </FilterChip>
            </div>
          </div>
        ) : null}
      </div>
    </WindowShell>
  )
}
