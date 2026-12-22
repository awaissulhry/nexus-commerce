'use client'

import Link from 'next/link'
import { CircleAlert, CircleCheck, Copy } from 'lucide-react'
import { Banner, Field, KeyValue } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, Spinner, Tag, Toggle } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import type { StyleAbilities } from '../../model'
import { duplicateHeld, noteWords, orderedParts, partWords, refusedAt, togglePart, type DuplicateDraft, type DuplicateModel } from '../duplicate-model'

export interface DuplicateActions {
  onClose?: () => void
  onDraft?: (draft: DuplicateDraft) => void
  onRetryOffer?: () => void
  onDuplicate?: () => void
}

/**
 * Duplicate style (W2a; design products.styles pop:styles.duplicate, opened from the product's ⋯; owb-pd-wf1, walk O11: no
 * "start from" picker any more): the source, the new code and name, the parts to copy — BOM · measurements · routing · labels, each saying what it holds or why it cannot be
 * picked; pictures copy with their count, options are held with their reason — and what the copy always takes. "The copy starts as a
 * draft linked to its source": its first revision and its history say where it came from. After the copy: what it took,
 * what it left out (in our words) and Open the copy. ⌘↵ duplicates. It fetches nothing.
 */
export function DuplicateDialog({ model, can, prefix, actions }: { model: DuplicateModel; can: Pick<StyleAbilities, 'manage'>; prefix: string; actions?: DuplicateActions }) {
  const t = useT('products')
  const held = duplicateHeld(model, can)
  const go = () => {
    if (!held && !model.done) actions?.onDuplicate?.()
  }
  const title = model.done ? t('duplicate.doneTitle', { code: model.done.style.code }) : t('duplicate.title', { code: model.source.code })
  const copyHref = model.done ? `${prefix}/products/styles/${model.done.style.id}?tab=overview` : null
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      title={title}
      subtitle={model.done ? undefined : t('duplicate.subtitle')}
      size="lg"
      busy={model.busy}
      footer={
        model.done ? (
          <>
            <Button onClick={() => actions?.onClose?.()}>{t('common.close')}</Button>
            {copyHref && (
              <Button variant="primary" asChild>
                <Link href={copyHref}>{t('duplicate.openCopy', { code: model.done.style.code })}</Link>
              </Button>
            )}
          </>
        ) : (
          <>
            <Button onClick={() => actions?.onClose?.()}>{t('common.back')}</Button>
            <Button variant="primary" heldReason={held ? t(held.key, held.params) : null} onClick={go} aria-keyshortcuts="Meta+Enter Control+Enter">
              <Copy size={13} aria-hidden /> {t('duplicate.go')}
            </Button>
          </>
        )
      }
    >
      <div
        className="fw-st-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            go()
          }
        }}
      >
        {model.done ? <Done model={model} /> : <Form model={model} actions={actions} />}
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
      </div>
    </Modal>
  )
}

function Form({ model, actions }: { model: DuplicateModel; actions?: DuplicateActions }) {
  const t = useT('products')
  const draft = model.draft
  const set = (patch: Partial<DuplicateDraft>) => actions?.onDraft?.({ ...draft, ...patch })
  const offer = model.offer?.status === 'ready' ? model.offer.value : null
  const source = model.source
  return (
    <>
      <KeyValue
        dense
        labelCase="sentence"
        items={[
          {
            label: t('duplicate.source'),
            value: (
              <span className="fw-st-inline">
                <b>{source.code}</b> {source.name}
              </span>
            ),
          },
          {
            label: t('duplicate.partsFrom'),
            value: !offer ? '—' : offer.revision ? t('duplicate.revision', { revision: offer.revision.revision, status: t(`revisionStatus.${offer.revision.status}`) }) : t('duplicate.noRevision'),
          },
        ]}
      />
      <div className="fw-st-form-grid">
        <Field label={t('duplicate.code')} required hint={t('identity.codeHint')} error={refusedAt(model.refused, 'code') ? t('duplicate.refusedCode') : undefined}>
          <Input value={draft.code} maxLength={24} autoFocus onChange={(event) => set({ code: event.target.value.toUpperCase() })} />
        </Field>
        <Field label={t('duplicate.name')} required error={refusedAt(model.refused, 'name') ? t('newStyle.refused') : undefined}>
          <Input value={draft.name} maxLength={200} onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <Field label={t('identity.season')} hint={t('duplicate.seasonHint')}>
          <Input value={draft.season} maxLength={20} onChange={(event) => set({ season: event.target.value })} />
        </Field>
      </div>

      <h3 className="fw-st-h3">{t('duplicate.parts')}</h3>
      {!model.offer || model.offer.status === 'loading' ? (
        <p className="fw-st-hint" role="status">
          <Spinner size={14} /> {t('duplicate.reading')}
        </p>
      ) : model.offer.status === 'error' ? (
        <Banner
          tone="danger"
          title={t('duplicate.offerFailed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetryOffer?.()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.offer.problem)}
        </Banner>
      ) : (
        <div className="fw-st-parts" role="group" aria-label={t('duplicate.parts')}>
          {orderedParts(model.offer.value).map((part) => {
            const words = partWords(part, model.offer?.status === 'ready' ? model.offer.value : { source: { ...source, status: 'DRAFT' }, revision: null })
            const on = draft.parts.includes(part.part as never)
            const refused = refusedAt(model.refused, 'parts') && !part.available
            return (
              <CheckboxCard
                key={part.part}
                title={
                  <span className="fw-st-inline">
                    {t(`duplicate.part.${part.part}`)}
                    {!part.available && <Tag tone={part.part === 'OPTIONS' ? 'neutral' : 'warning'}>{t(part.part === 'OPTIONS' ? 'duplicate.later' : 'duplicate.notNow')}</Tag>}
                    {refused && <Tag tone="danger">{t('duplicate.refusedPart')}</Tag>}
                  </span>
                }
                description={t(words.key, words.params)}
                checked={on}
                selected={on}
                disabled={!part.available || model.busy}
                onChange={() => {
                  if (offer) set(togglePart(draft, offer, part.part))
                }}
              />
            )
          })}
        </div>
      )}
      <ul className="fw-st-list">
        <li>{t('duplicate.always')}</li>
        <li>{t('duplicate.linked')}</li>
        {offer && offer.customerColourways > 0 && (
          <li className="fw-st-inline">
            <CircleAlert size={13} aria-hidden /> {t('duplicate.customerColourways', { count: offer.customerColourways })}
          </li>
        )}
        {offer && offer.droppedSizes.length > 0 && (
          <li className="fw-st-inline">
            <CircleAlert size={13} aria-hidden /> {t('duplicate.note.sizes', { sizes: offer.droppedSizes.join(', ') })}
          </li>
        )}
      </ul>
      <Field label={t('duplicate.skus')} hint={t('duplicate.skusHint', { count: offer?.colourways ?? 0 })}>
        <span className="fw-st-inline">
          <Toggle checked={draft.generateSkus} onChange={(next) => set({ generateSkus: next })} aria-label={t('duplicate.skus')} />
          {t(draft.generateSkus ? 'common.yes' : 'common.no')}
        </span>
      </Field>
    </>
  )
}

function Done({ model }: { model: DuplicateModel }) {
  const t = useT('products')
  const done = model.done!
  const copied = done.copied
  return (
    <>
      <Banner tone="success" title={<span className="fw-st-inline"><CircleCheck size={14} aria-hidden /> {t('duplicate.done', { code: done.style.code, from: copied.from.code })}</span>}>
        <p>{copied.from.revision !== null ? t('duplicate.doneRevision', { revision: copied.from.revision }) : t('duplicate.doneNoRevision')}</p>
      </Banner>
      <KeyValue
        columns={2}
        dense
        labelCase="sentence"
        items={[
          { label: t('duplicate.copied.parts'), value: copied.parts.length ? copied.parts.map((part) => t(`duplicate.part.${part}`)).join(' · ') : t('duplicate.copied.identityOnly') },
          { label: t('duplicate.copied.colourways'), value: String(copied.colourways) },
          { label: t('duplicate.copied.bomLines'), value: String(copied.bomLines) },
          { label: t('duplicate.copied.routingSteps'), value: String(copied.routingSteps) },
          { label: t('duplicate.copied.label'), value: t(copied.label ? 'common.yes' : 'common.no') },
          { label: t('duplicate.copied.skus'), value: String(copied.skus) },
          { label: t('duplicate.copied.pictures'), value: String(copied.pictures ?? 0) }, // gh-s4 (glitch hunt ST-6)
        ]}
      />
      {done.notes.length > 0 && (
        <Banner tone="warning" title={t('duplicate.notesTitle', { count: done.notes.length })}>
          <ul className="fw-st-list">
            {done.notes.map((note, index) => {
              const words = noteWords(note)
              return <li key={index}>{t(words.key, words.params)}</li>
            })}
          </ul>
        </Banner>
      )}
      <p className="fw-st-hint">{t('duplicate.doneNext')}</p>
    </>
  )
}
