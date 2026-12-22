'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Check, Printer, Tag } from 'lucide-react'
import { ELSEWHERE_REASONS, elsewhereWords } from '@nexus/factory-domain/production/serials/owed'
import { REASON_MAX } from '@nexus/factory-domain/production/serials/rules'
import { Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Spinner } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { OverviewCard } from '../../../lib/record-overview/Overview'
import type { LabelsOwedRead, OwedLine, OwedWait } from '../api'
import { LABELS_OWED_NS, lineName, printable, quantityOf, reasonHeld, saidOf, titleOf, wayOf, type OwedRights } from '../model'
import './labels-owed.css'

/** "They have one from elsewhere" of one line: how many, and why. */
export interface ElsewhereDraft {
  readonly cellId: string
  readonly quantity: string
  readonly reason: string
}

export interface LabelsOwedModel {
  readonly read: LabelsOwedRead
  readonly prefix: string
  readonly rights: OwedRights
  /** What runs now: `all`, or a line. */
  readonly busy: string | null
  readonly draft: ElsewhereDraft | null
  /** Why a size did not print at the last press. */
  readonly waits: readonly OwedWait[]
  readonly problem: string | null
  /** An order that was started without a label: the act that makes it, on the line. */
  readonly labelAct?: (styleId: string) => ReactNode
}

export type LabelsOwedAction =
  | { readonly type: 'print'; readonly line: OwedLine }
  | { readonly type: 'printAll' }
  | { readonly type: 'open'; readonly line: OwedLine }
  | { readonly type: 'draft'; readonly draft: ElsewhereDraft }
  | { readonly type: 'close' }
  /** One press on a fixed reason, or the person's own words. */
  | { readonly type: 'say'; readonly line: OwedLine; readonly quantity: number; readonly reason: string }
  | { readonly type: 'takeBack'; readonly noteId: string }
  /** "The label is on and good", and its undo. */
  | { readonly type: 'look'; readonly line: OwedLine }
  | { readonly type: 'lookBack'; readonly line: OwedLine; readonly at: string }

/** The garments that were released and have no label: print now, or it comes from elsewhere. Nothing to say draws nothing. View only. */
export function LabelsOwedView({ model, onAction }: { readonly model: LabelsOwedModel; readonly onAction: (action: LabelsOwedAction) => void }) {
  const t = useT(LABELS_OWED_NS)
  const { read, busy } = model
  if (read.lines.length === 0) return null
  const all = printable(read.lines)
  const held = busy ? t('busy') : null
  const many = read.lines.filter((line) => line.owed > 0 && line.may.print).length > 1
  return (
    <OverviewCard
      icon={<Tag aria-hidden />}
      tone={read.total > 0 || read.lines.some((line) => line.toLook > 0) ? 'yellow' : 'slate'}
      title={t(titleOf(read.lines))}
      count={read.total > 0 ? read.total : null}
      {...(many
        ? {
            aside: (
              <Button size="sm" variant="primary" heldReason={held} onClick={() => onAction({ type: 'printAll' })}>
                {busy === 'all' ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t('printAll', { count: all.count })}
              </Button>
            ),
          }
        : {})}
    >
      <ul className="fw-owed-lines">
        {read.lines.map((line) => (
          <Line key={line.workOrderSizeId} line={line} model={model} held={held} onAction={onAction} />
        ))}
      </ul>
      {model.problem ? (
        <span role="alert" className="fw-owed-why">
          {t(`problem.${model.problem}`)}
        </span>
      ) : null}
    </OverviewCard>
  )
}

function Line({ line, model, held, onAction }: { readonly line: OwedLine; readonly model: LabelsOwedModel; readonly held: string | null; readonly onAction: (action: LabelsOwedAction) => void }) {
  const t = useT(LABELS_OWED_NS)
  const locale = useLocale()
  const wait = model.waits.find((one) => one.workOrderSizeId === line.workOrderSizeId) ?? null
  const way = wait ? wayOf(wait, line.style.id, model.prefix, model.rights) : null
  const draft = model.draft?.cellId === line.workOrderSizeId ? model.draft : null
  const said = [line.owed > 0 ? t('owed', { count: line.owed }) : null, line.owed > 0 && line.printerFailed ? t('printerFailed', { count: line.owed }) : null, line.left > 0 ? t('left', { count: line.left }) : null].filter(Boolean)
  return (
    <li>
      <span className="fw-owed-name">{lineName(line)}</span>
      {said.length > 0 ? <span>{said.join(' ')}</span> : null}
      {wait ? (
        <span role="alert" className="fw-owed-why">
          {t(`wait.${wait.label}`, { size: line.size })}{' '}
          {way ? (
            <Link className="fw-q-link" href={way.href}>
              {t(`do.${way.key}`)}
            </Link>
          ) : null}
        </span>
      ) : null}
      {wait?.label === 'NO_TEMPLATE' ? (model.labelAct?.(line.style.id) ?? null) : null}
      {(line.owed > 0 && line.may.print) || (line.unlabelled > 0 && line.may.elsewhere) ? (
        <span className="fw-owed-acts">
          {line.owed > 0 && line.may.print ? (
            <Button size="sm" heldReason={held} onClick={() => onAction({ type: 'print', line })}>
              {model.busy === line.workOrderSizeId ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t('print', { count: line.owed })}
            </Button>
          ) : null}
          {line.unlabelled > 0 && line.may.elsewhere ? (
            <Button size="sm" variant="ghost" heldReason={held} aria-expanded={draft !== null} onClick={() => onAction(draft ? { type: 'close' } : { type: 'open', line })}>
              {t('elsewhere', { count: saidOf(line) })}
            </Button>
          ) : null}
        </span>
      ) : null}
      {line.toLook > 0 ? (
        <span className="fw-owed-note">
          {t('toLook', { count: line.toLook })}{' '}
          {line.may.look ? (
            <Button size="sm" heldReason={held} onClick={() => onAction({ type: 'look', line })}>
              {model.busy === `${line.workOrderSizeId}.look` ? <Spinner size={14} /> : <Check size={14} aria-hidden />} {t('look', { count: line.toLook })}
            </Button>
          ) : null}
        </span>
      ) : null}
      {draft ? <Elsewhere line={line} draft={draft} held={held} onAction={onAction} /> : null}
      {line.elsewhere.map((note) => (
        <span key={note.id} className="fw-owed-note">
          {t('from', { count: note.quantity, reason: elsewhereWords(note.reason, locale) })}{' '}
          {line.may.elsewhere ? (
            <Button size="sm" variant="ghost" heldReason={held} onClick={() => onAction({ type: 'takeBack', noteId: note.id })}>
              {t('takeBack')}
            </Button>
          ) : null}
        </span>
      ))}
      {line.looked.map((look) => (
        <span key={look.at} className="fw-owed-note">
          {t('looked', { count: look.quantity })}{' '}
          {line.may.look ? (
            <Button size="sm" variant="ghost" heldReason={held} onClick={() => onAction({ type: 'lookBack', line, at: look.at })}>
              {t('takeBack')}
            </Button>
          ) : null}
        </span>
      ))}
    </li>
  )
}

function Elsewhere({ line, draft, held, onAction }: { readonly line: OwedLine; readonly draft: ElsewhereDraft; readonly held: string | null; readonly onAction: (action: LabelsOwedAction) => void }) {
  const t = useT(LABELS_OWED_NS)
  const locale = useLocale()
  const quantity = quantityOf(draft.quantity, line.unlabelled)
  const wrong = quantity === null ? t('howManyHeld', { count: line.unlabelled }) : null
  return (
    <div className="fw-owed-why" role="group" aria-label={t('whyTitle')}>
      {line.unlabelled > 1 ? (
        <Field label={t('howMany')} {...(wrong ? { error: wrong } : {})}>
          <Input inputMode="numeric" value={draft.quantity} onChange={(event) => onAction({ type: 'draft', draft: { ...draft, quantity: event.target.value } })} />
        </Field>
      ) : null}
      <b>{t('whyTitle')}</b>
      <span className="fw-owed-acts">
        {ELSEWHERE_REASONS.map(({ code, words }) => (
          <FilterChip key={code} pressed={false} onClick={() => (held || quantity === null ? undefined : onAction({ type: 'say', line, quantity, reason: words.en }))}>
            {words[locale === 'it' ? 'it' : 'en']}
          </FilterChip>
        ))}
      </span>
      <span className="fw-owed-own">
        <Field label={t('own')}>
          <Input value={draft.reason} maxLength={REASON_MAX} onChange={(event) => onAction({ type: 'draft', draft: { ...draft, reason: event.target.value } })} />
        </Field>
        <Button size="sm" heldReason={held ?? wrong ?? (reasonHeld(draft.reason) ? t('reasonHeld') : null)} onClick={() => quantity !== null && onAction({ type: 'say', line, quantity, reason: draft.reason.trim() })}>
          {t('save')}
        </Button>
      </span>
    </div>
  )
}
