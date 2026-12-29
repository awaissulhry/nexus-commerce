'use client'

import type { ReactNode } from 'react'
import { Camera, PackageOpen, Ruler, ScanLine, ShieldAlert, Wrench } from 'lucide-react'
import { Banner, Field, KeyValue } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, RadioCard, Select } from '@nexus/ui/primitives'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { useLocale, useScopedT, useT } from '../../../lib/i18n/provider'
import { NumberStepper } from '../../../lib/number-field/NumberField'
import type { ClaimPage, ClaimType } from '../api'
import {
  addPhotoHeld,
  CASE_GROUP,
  complaintItems,
  fieldId,
  itemOf,
  LIMITS,
  photoGroups,
  photosNeeded,
  photosOf,
  returnableCount,
  sendHeldKey,
  WHOLE_DELIVERY,
  type ClaimActions,
  type ClaimViewModel,
  type Step,
} from '../model'
import { itemFacts, itemTitle } from './items'
import { useShown } from './shown'
import { RepairDetailsStep, RepairItemStep, RepairReview } from '../types/repair/Steps'
// B-W2b-346 (SAL-298, RX2:01): the remake's own steps and words.
import { offeredTypes, REMAKE_KEYS, remakePhotoKey, typeKey } from '../types/remake/model'
import { RemakeDetailsStep, RemakeItemStep, RemakePhotosIntro, RemakeReview } from '../types/remake/view/RemakeSteps'

interface StepProps {
  page: ClaimPage
  model: ClaimViewModel
  actions?: ClaimActions
}

const TYPE_ICON: Record<ClaimType, ReactNode> = {
  RETURN: <PackageOpen size={22} aria-hidden />,
  COMPLAINT: <ShieldAlert size={22} aria-hidden />,
  REMAKE: <Ruler size={22} aria-hidden />,
  // B-W2b-342: a repair or an alteration (types/repair).
  REPAIR: <Wrench size={22} aria-hidden />,
}

/** A problem under a group of choices (a fieldset): said, and read with the group. */
export function GroupError({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null
  return (
    <p id={`${id}-error`} className="fw-claimlink-error" role="alert">
      {text}
    </p>
  )
}

/** Design sec:type — What do you need? Big choice cards, each with only its own questions. */
export function TypeStep({ page, model, actions }: StepProps) {
  const t = useScopedT('link-claim')
  const r = useT('returns-repair')
  const { error } = useShown(model, page)
  const id = fieldId('type')
  const problem = error('type')
  const nothingBack = returnableCount(page) === 0
  return (
    <>
      <fieldset className="fw-claimlink-fieldset" id={id} aria-describedby={problem ? `${id}-error` : undefined}>
        <legend className="fw-claimlink-vh">{t('step.type.title')}</legend>
        <div className="fw-claimlink-choices">
          {offeredTypes(page).map((type) => (
            <RadioCard
              key={type}
              name="fw-prodcall-type"
              value={type}
              checked={model.form.type === type}
              selected={model.form.type === type}
              onChange={() => actions?.onType?.(type)}
              title={
                <span className="fw-claimlink-choice">
                  <span className="fw-claimlink-choice-icon">{TYPE_ICON[type]}</span>
                  <span>{type === 'REPAIR' ? r('link.type.title') : t(typeKey(type, 'typeTitle'))}</span>
                </span>
              }
              description={type === 'REPAIR' ? r('link.type.body') : (type === 'RETURN' || type === 'REMAKE') && nothingBack ? t(type === 'REMAKE' ? REMAKE_KEYS.typeNone : 'type.RETURN.none') : t(typeKey(type, 'typeBody'))}
            />
          ))}
        </div>
        <GroupError id={id} text={problem} />
      </fieldset>
      <p className="fw-claimlink-hint">
        {/* B-W2b-342 + B-W2b-346: the hint names only what this page does not offer. */}
        {page.types.includes('REPAIR')
          ? r(offeredTypes(page).includes('REMAKE') ? 'link.type.laterSafety' : 'link.type.later', { sender: page.sender.companyName })
          : t(offeredTypes(page).includes('REMAKE') ? REMAKE_KEYS.later : 'type.later', { sender: page.sender.companyName })}
      </p>
    </>
  )
}

/** The serial: scanned from the label with the camera, or typed (design sec:item "Scan fills the serial"). */
export function SerialField({ id, value, error, onChange, onScan }: { id: string; value: string; error?: string; onChange: (value: string) => void; onScan: () => void }) {
  const t = useT('link-claim')
  return (
    <Field label={t('item.serial')} hint={t('item.serialHint')} error={error} htmlFor={id}>
      <div className="fw-claimlink-serial">
        <Input id={id} value={value} autoComplete="off" spellCheck={false} onChange={(event) => onChange(event.target.value)} />
        <Button onClick={onScan}>
          <ScanLine size={16} aria-hidden /> {t('item.scan')}
        </Button>
      </div>
    </Field>
  )
}

/** Design sec:item — Which item, from the order's items: what comes back (pieces, serial), or the one item of a complaint. */
export function ItemStep({ page, model, actions }: StepProps) {
  if (model.form.type === 'REPAIR') return <RepairItemStep page={page} model={model} actions={actions} />
  if (model.form.type === 'REMAKE') return <RemakeItemStep page={page} model={model} actions={actions} />
  return model.form.type === 'COMPLAINT' ? <ComplaintItem page={page} model={model} actions={actions} /> : <ReturnItems page={page} model={model} actions={actions} />
}

function ReturnItems({ page, model, actions }: StepProps) {
  const t = useT('link-claim')
  const locale = useLocale()
  const { error } = useShown(model, page)
  const id = fieldId('items')
  const problem = error('items')
  if (returnableCount(page) === 0) {
    return (
      <Banner
        tone="info"
        title={t('item.nothingBack', { record: t(`record.of.${page.record.type === 'Shipment' ? 'Shipment' : 'SalesOrder'}`) })}
        action={
          page.types.includes('COMPLAINT') ? (
            <Button size="sm" onClick={() => actions?.onType?.('COMPLAINT')}>
              {t('item.toComplaint')}
            </Button>
          ) : undefined
        }
      >
        {t('item.nothingBackBody', { sender: page.sender.companyName })}
      </Banner>
    )
  }
  return (
    <fieldset className="fw-claimlink-fieldset" id={id} aria-describedby={problem ? `${id}-error` : undefined}>
      <legend className="fw-claimlink-vh">{t('item.legend.RETURN')}</legend>
      <ul className="fw-claimlink-items">
        {page.items.map((item) => {
          const pick = model.form.picks.find((entry) => entry.key === item.key)
          const none = item.canReturn < 1
          const at = (field: string) => fieldId(`pick.${item.key}.${field}`)
          return (
            <li key={item.key} className="fw-claimlink-item">
              <CheckboxCard
                checked={!!pick}
                selected={!!pick}
                aria-disabled={none || undefined}
                className={none ? 'fw-claimlink-held' : undefined}
                onChange={() => !none && actions?.onTogglePick?.(item.key)}
                title={itemTitle(item, t)}
                description={
                  <span className="fw-claimlink-lines">
                    <span>{itemFacts(item, t, { locale, timeZone: model.timeZone })}</span>
                    <span>{none ? t('item.noneLeft') : t('item.canReturn', { count: item.canReturn, received: item.received })}</span>
                    {item.windowWarning && !none && <span className="fw-claimlink-warn">{t('item.late')}</span>}
                  </span>
                }
              />
              {pick && (
                <div className="fw-claimlink-pick">
                  <Field label={t('item.pieces')} hint={t('item.piecesHint', { max: item.canReturn })} error={error(`pick.${item.key}.quantity`)} htmlFor={at('quantity')}>
                    <NumberStepper
                      id={at('quantity')}
                      value={pick.quantity}
                      min={1}
                      max={item.canReturn}
                      decrementLabel={t('item.less')}
                      incrementLabel={t('item.more')}
                      onChange={(quantity) => actions?.onPick?.(item.key, { quantity })}
                    />
                  </Field>
                  <SerialField id={at('serial')} value={pick.serial} error={error(`pick.${item.key}.serial`)} onChange={(serial) => actions?.onPick?.(item.key, { serial })} onScan={() => actions?.onScan?.(item.key)} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <GroupError id={id} text={problem} />
    </fieldset>
  )
}

function ComplaintItem({ page, model, actions }: StepProps) {
  const t = useT('link-claim')
  const locale = useLocale()
  const { error } = useShown(model, page)
  const id = fieldId('complaintItem')
  const problem = error('complaintItem')
  const form = model.form
  return (
    <>
      <fieldset className="fw-claimlink-fieldset" id={id} aria-describedby={problem ? `${id}-error` : undefined}>
        <legend className="fw-claimlink-vh">{t('item.legend.COMPLAINT')}</legend>
        <div className="fw-claimlink-items">
          {complaintItems(page).map((item) => (
            <RadioCard
              key={item.key}
              name="fw-claimlink-item"
              value={item.key}
              checked={form.itemKey === item.key}
              selected={form.itemKey === item.key}
              onChange={() => actions?.onComplaintItem?.(item.key)}
              title={itemTitle(item, t)}
              description={itemFacts(item, t, { locale, timeZone: model.timeZone })}
            />
          ))}
          <RadioCard
            name="fw-claimlink-item"
            value={WHOLE_DELIVERY}
            checked={form.itemKey === WHOLE_DELIVERY}
            selected={form.itemKey === WHOLE_DELIVERY}
            onChange={() => actions?.onComplaintItem?.(WHOLE_DELIVERY)}
            title={t('item.whole')}
            description={t('item.wholeBody')}
          />
        </div>
        <GroupError id={id} text={problem} />
      </fieldset>
      <div className="fw-claimlink-pair">
        <SerialField id={fieldId('serial')} value={form.serial} error={error('serial')} onChange={(value) => actions?.onField?.('serial', value)} onScan={() => actions?.onScan?.('serial')} />
        <Field label={t('item.batch')} hint={t('item.batchHint')} error={error('batchNumber')} htmlFor={fieldId('batchNumber')}>
          <Input id={fieldId('batchNumber')} value={form.batchNumber} autoComplete="off" spellCheck={false} onChange={(event) => actions?.onField?.('batchNumber', event.target.value)} />
        </Field>
      </div>
    </>
  )
}

/** Design sec:details — Tell us more: the questions of the type (a return's reason per item and what you would like; a complaint's words). */
export function DetailsStep({ page, model, actions }: StepProps) {
  const t = useT('link-claim')
  const locale = useLocale()
  const { error } = useShown(model, page)
  const form = model.form
  const reference = (
    <Field label={t('details.yourRef')} hint={t('details.yourRefHint')} error={error('customerRef')} htmlFor={fieldId('customerRef')}>
      <Input id={fieldId('customerRef')} value={form.customerRef} autoComplete="off" onChange={(event) => actions?.onField?.('customerRef', event.target.value)} />
    </Field>
  )
  if (form.type === 'REPAIR') return <RepairDetailsStep page={page} model={model} actions={actions} />
  if (form.type === 'REMAKE') return <RemakeDetailsStep page={page} model={model} actions={actions} />
  if (form.type === 'COMPLAINT') {
    return (
      <>
        <Field label={t('details.description')} required hint={t('details.descriptionHint')} error={error('description')} htmlFor={fieldId('description')}>
          <Textarea id={fieldId('description')} rows={6} limit={LIMITS.description} value={form.description} onChange={(event) => actions?.onField?.('description', event.target.value)} />
        </Field>
        {reference}
      </>
    )
  }
  return (
    <>
      {form.picks.map((pick) => {
        const item = itemOf(page, pick.key)
        const reason = page.reasons.find((entry) => entry.code === pick.reasonCode)
        const at = (field: string) => fieldId(`pick.${pick.key}.${field}`)
        return (
          <section key={pick.key} className="fw-claimlink-group" aria-labelledby={`${at('group')}-title`}>
            <h3 id={`${at('group')}-title`} className="fw-claimlink-h3">
              {itemTitle(item, t)}
            </h3>
            <p className="fw-claimlink-sub">{[t('details.pieces', { count: pick.quantity }), item ? itemFacts(item, t, { locale, timeZone: model.timeZone }) : null].filter(Boolean).join(' · ')}</p>
            <Field label={t('details.reason')} required error={error(`pick.${pick.key}.reason`)} htmlFor={at('reason')}>
              <Select id={at('reason')} value={pick.reasonCode ?? ''} onChange={(event) => actions?.onPick?.(pick.key, { reasonCode: event.target.value || null })}>
                <option value="">{t('details.reasonChoose')}</option>
                {page.reasons.map((entry) => (
                  <option key={entry.code} value={entry.code}>
                    {entry.words[locale]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t(reason?.needsNote ? 'details.reasonNoteNeeded' : 'details.reasonNote')}
              required={!!reason?.needsNote}
              hint={t('details.reasonNoteHint')}
              error={error(`pick.${pick.key}.reasonNote`)}
              htmlFor={at('reasonNote')}
            >
              <Textarea id={at('reasonNote')} rows={3} limit={LIMITS.reasonNote} value={pick.reasonNote} onChange={(event) => actions?.onPick?.(pick.key, { reasonNote: event.target.value })} />
            </Field>
          </section>
        )
      })}
      <fieldset className="fw-claimlink-fieldset">
        <legend className="fw-claimlink-legend">{t('details.outcome')}</legend>
        <p className="fw-claimlink-hint">{t('details.outcomeHint')}</p>
        <div className="fw-claimlink-rows">
          {[null, ...page.outcomes.map((outcome) => outcome.code)].map((code) => (
            <RadioCard
              key={code ?? 'NONE'}
              variant="row"
              name="fw-cl-outcome"
              value={code ?? 'NONE'}
              checked={form.outcomeWanted === code}
              selected={form.outcomeWanted === code}
              onChange={() => actions?.onOutcome?.(code)}
              title={t(code ? `outcome.${code}` : 'outcome.none')}
            />
          ))}
        </div>
      </fieldset>
      {reference}
      <Field label={t('details.note')} hint={t('details.noteHint')} error={error('note')} htmlFor={fieldId('note')}>
        <Textarea id={fieldId('note')} rows={3} limit={LIMITS.note} value={form.note} onChange={(event) => actions?.onField?.('note', event.target.value)} />
      </Field>
    </>
  )
}

/** Design sec:photos — damage and fit photos, marked to circle the problem; at least two of a damage. */
export function PhotosStep({ page, model, actions }: StepProps) {
  const t = useScopedT('link-claim')
  const { error } = useShown(model, page)
  const form = model.form
  const remake = form.type === 'REMAKE'
  return (
    <>
      <p className="fw-claimlink-hint">{t('photos.intro')}</p>
      {remake && <RemakePhotosIntro />}
      {photoGroups(form).map((group) => {
        const needed = photosNeeded(form, group)
        const shots = photosOf(model.photos, group)
        const held = addPhotoHeld(model.photos, group)
        const title = group === CASE_GROUP ? t('photos.case') : itemTitle(itemOf(page, group), t)
        const id = fieldId(`photos.${group}`)
        const problem = error(`photos.${group}`)
        return (
          <section key={group} id={id} className="fw-claimlink-group" aria-labelledby={`${id}-title`} aria-describedby={problem ? `${id}-error` : undefined}>
            <h3 id={`${id}-title`} className="fw-claimlink-h3">
              {title}
            </h3>
            <p className="fw-claimlink-sub">{needed > 0 ? t(remake ? 'returns-remake:claim.photos.needed' : 'photos.needed', { needed, count: shots.length }) : t('photos.optional', { count: shots.length })}</p>
            {shots.length > 0 && (
              <ul className="fw-claimlink-photos">
                {shots.map((shot, index) => (
                  <li key={shot.id} className="fw-claimlink-photo">
                    {/* A photo taken on this page (a blob address, or a made-up picture in the design cases). */}
                    <img src={shot.src} alt={t('photos.alt', { n: index + 1, title })} />
                    <span className="fw-claimlink-sub">{remake && remakePhotoKey(index) ? t(remakePhotoKey(index)!) : shot.marks > 0 ? t('photos.labelMarks', { n: index + 1, count: shot.marks }) : t('photos.label', { n: index + 1 })}</span>
                    <Button size="sm" variant="quiet" aria-label={t('photos.removeOne', { n: index + 1, title })} onClick={() => actions?.onRemovePhoto?.(shot.id)}>
                      {t('photos.remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <GroupError id={id} text={problem} />
            <div>
              <Button onClick={() => actions?.onAddPhoto?.(group)} heldReason={held ? t(held, { max: LIMITS.photos }) : null}>
                <Camera size={16} aria-hidden /> {t('photos.add')}
              </Button>
            </div>
          </section>
        )
      })}
      <p className="fw-claimlink-hint">{t('photos.after')}</p>
    </>
  )
}

/** One part of the check, with Change (back to its step). */
export function Summary({ title, step, actions, children }: { title: string; step: Step; actions?: ClaimActions; children: ReactNode }) {
  const t = useT('link-claim')
  return (
    <section className="fw-claimlink-summary" aria-label={title}>
      <div className="fw-claimlink-summary-head">
        <h3 className="fw-claimlink-h3">{title}</h3>
        <Button size="sm" variant="quiet" aria-label={t('review.changeOf', { what: title })} onClick={() => actions?.onStep?.(step)}>
          {t('review.change')}
        </Button>
      </div>
      {children}
    </section>
  )
}

/** Design sec:review — Check and send, on one screen: what you need, the items, what you told us, the photos, your name. */
export function ReviewStep({ page, model, actions }: StepProps) {
  const t = useScopedT('link-claim')
  const r = useT('returns-repair')
  const locale = useLocale()
  const { error } = useShown(model, page)
  const form = model.form
  const held = sendHeldKey(page)
  const none = t('review.none')
  return (
    <>
      <Summary title={t('review.what')} step="type" actions={actions}>
        <p className="fw-claimlink-value">{form.type === 'REPAIR' ? r('link.type.title') : form.type ? t(typeKey(form.type, 'typeTitle')) : none}</p>
      </Summary>
      {form.type === 'REPAIR' ? (
        <RepairReview page={page} model={model} actions={actions} />
      ) : form.type === 'REMAKE' ? (
        <RemakeReview page={page} model={model} actions={actions} />
      ) : form.type === 'RETURN' ? (
        <>
          <Summary title={t('review.items')} step="item" actions={actions}>
            <ul className="fw-claimlink-review-items">
              {form.picks.map((pick) => {
                const item = itemOf(page, pick.key)
                const reason = page.reasons.find((entry) => entry.code === pick.reasonCode)
                return (
                  <li key={pick.key}>
                    <strong>{itemTitle(item, t)}</strong>
                    <KeyValue
                      labelCase="sentence"
                      items={[
                        { label: t('review.pieces'), value: String(pick.quantity) },
                        { label: t('details.reason'), value: reason ? reason.words[locale] : none },
                        ...(pick.reasonNote.trim() ? [{ label: t('details.reasonNote'), value: <span className="fw-claimlink-pre">{pick.reasonNote.trim()}</span> }] : []),
                        ...(pick.serial.trim() ? [{ label: t('item.serial'), value: pick.serial.trim() }] : []),
                      ]}
                    />
                  </li>
                )
              })}
            </ul>
          </Summary>
          <Summary title={t('review.details')} step="details" actions={actions}>
            <KeyValue
              labelCase="sentence"
              items={[
                { label: t('details.outcome'), value: t(form.outcomeWanted ? `outcome.${form.outcomeWanted}` : 'outcome.none') },
                { label: t('details.yourRef'), value: form.customerRef.trim() || none },
                { label: t('details.note'), value: form.note.trim() ? <span className="fw-claimlink-pre">{form.note.trim()}</span> : none },
              ]}
            />
          </Summary>
        </>
      ) : (
        <>
          <Summary title={t('review.item')} step="item" actions={actions}>
            <KeyValue
              labelCase="sentence"
              items={[
                { label: t('review.item'), value: form.itemKey === WHOLE_DELIVERY ? t('item.whole') : itemTitle(itemOf(page, form.itemKey), t) },
                { label: t('item.serial'), value: form.serial.trim() || none },
                { label: t('item.batch'), value: form.batchNumber.trim() || none },
              ]}
            />
          </Summary>
          <Summary title={t('review.details')} step="details" actions={actions}>
            <KeyValue
              labelCase="sentence"
              items={[
                { label: t('details.description'), value: <span className="fw-claimlink-pre">{form.description.trim() || none}</span> },
                { label: t('details.yourRef'), value: form.customerRef.trim() || none },
              ]}
            />
          </Summary>
        </>
      )}
      {form.type !== 'REMAKE' && (
      <Summary title={t('review.photos')} step="photos" actions={actions}>
        <KeyValue
          labelCase="sentence"
          items={photoGroups(form).map((group) => ({
            label: group === CASE_GROUP ? t('photos.case') : itemTitle(itemOf(page, group), t),
            value: t('review.photoCount', { count: photosOf(model.photos, group).length }),
          }))}
        />
      </Summary>
      )}
      <Field label={t('review.name')} hint={t('review.nameHint')} error={error('typedName')} htmlFor={fieldId('typedName')}>
        <Input id={fieldId('typedName')} value={form.typedName} autoComplete="name" onChange={(event) => actions?.onField?.('typedName', event.target.value)} />
      </Field>
      <p className="fw-claimlink-hint">{held ? t(held, { sender: page.sender.companyName }) : t('review.uses', { count: page.link.usesLeft })}</p>
    </>
  )
}
