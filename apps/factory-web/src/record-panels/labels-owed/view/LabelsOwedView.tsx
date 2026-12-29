'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, Printer, Tag } from 'lucide-react'
import { ELSEWHERE_REASONS, elsewhereWords, NOT_GOOD_REASONS } from '@nexus/factory-domain/production/serials/owed'
import { REASON_MAX } from '@nexus/factory-domain/production/serials/rules'
import { Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Spinner } from '@nexus/ui/primitives'
import { formatDayTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { OverviewCard } from '../../../lib/record-overview/Overview'
import type { LabelsOwedRead, OwedLine, OwedWait } from '../api'
import { LABELS_OWED_NS, lineName, LINES_SHOWN, printable, quantityOf, reasonHeld, saidOf, titleOf, wayOf, type OwedRights } from '../model'
import './labels-owed.css'

/** What is said of one line with a reason: "They have one from elsewhere", or "Not good" (printed again): how many, or which ones, and why. */
export interface ElsewhereDraft {
  readonly act: 'elsewhere' | 'notGood'
  readonly cellId: string
  readonly quantity: string
  /** Of garments with a number of their own: the ones chosen. */
  readonly serialIds: readonly string[]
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
  /** This list's labels were made as a PDF a moment ago: it did not come, or it can be printed again. */
  readonly file?: { readonly came: boolean; readonly name: string; readonly count: number } | null
  /** An order that was started without a label: the act that makes it, on the line. */
  readonly labelAct?: (styleId: string) => ReactNode
  /** A textile part without fibres: where they are filled in, and "Print without them". */
  readonly fibresAct?: (line: OwedLine, why: OwedWait['labelWhy']) => ReactNode
}

export type LabelsOwedAction =
  | { readonly type: 'print'; readonly line: OwedLine }
  | { readonly type: 'printAll' }
  | { readonly type: 'file' }
  | { readonly type: 'open'; readonly line: OwedLine; readonly act: ElsewhereDraft['act'] }
  | { readonly type: 'draft'; readonly draft: ElsewhereDraft }
  | { readonly type: 'close' }
  /** One press on a fixed reason, or the person's own words. */
  | { readonly type: 'say'; readonly line: OwedLine; readonly quantity: number; readonly reason: string }
  | { readonly type: 'takeBack'; readonly noteId: string }
  /** "Not good": printed again. */
  | { readonly type: 'again'; readonly line: OwedLine; readonly quantity: number; readonly serialIds: readonly string[]; readonly reason: string }
  /** "The label is on and good", and its undo. */
  | { readonly type: 'look'; readonly line: OwedLine }
  | { readonly type: 'lookBack'; readonly line: OwedLine; readonly at: string }

/** The garments that were released and have no label: print now, or it comes from elsewhere. Nothing to say draws nothing. View only. */
export function LabelsOwedView({ model, onAction }: { readonly model: LabelsOwedModel; readonly onAction: (action: LabelsOwedAction) => void }) {
  const t = useT(LABELS_OWED_NS)
  const { read, busy } = model
  const [whole, setWhole] = useState(false)
  if (read.lines.length === 0 && (!model.file || model.file.came)) return null
  const lines = whole ? read.lines : read.lines.slice(0, LINES_SHOWN)
  const all = printable(read.lines)
  const held = busy ? t('busy') : null
  const many = read.lines.filter((line) => line.owed > 0 && line.may.print).length > 1
  return (
    <OverviewCard
      className="fw-owed"
      icon={<Tag aria-hidden />}
      tone={read.total > 0 || read.toLook > 0 ? 'yellow' : 'slate'}
      title={t(titleOf(read.lines))}
      count={read.total > 0 ? read.total : read.toLook > 0 ? read.toLook : null}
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
      {model.file ? (
        <div role={!model.file.came ? 'alert' : 'status'} className="fw-owed-why">
          {t(!model.file.came ? 'file.lost' : 'file.made')}
          <Button size="sm" variant={!model.file.came ? 'primary' : 'secondary'} heldReason={held} onClick={() => onAction({ type: 'file' })}>
            {busy === 'file' ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t(!model.file.came ? 'file.again' : 'file.once', { count: model.file.count, name: model.file.name })}
          </Button>
        </div>
      ) : null}
      <ul className="fw-owed-lines">
        {lines.map((line) => (
          <Line key={line.workOrderSizeId} line={line} model={model} held={held} onAction={onAction} />
        ))}
      </ul>
      {lines.length < read.lines.length ? (
        <Button size="sm" variant="ghost" onClick={() => setWhole(true)}>
          {t('showAll', { count: read.lines.length })}
        </Button>
      ) : null}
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
      {wait?.label === 'NO_FIBRES' && model.fibresAct ? (
        <span role="alert" className="fw-owed-why">
          {model.fibresAct(line, wait.labelWhy)}
        </span>
      ) : wait ? (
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
            <Button size="sm" variant="ghost" heldReason={held} aria-expanded={draft?.act === 'elsewhere'} onClick={() => onAction(draft?.act === 'elsewhere' ? { type: 'close' } : { type: 'open', line, act: 'elsewhere' })}>
              {t('elsewhere', { count: saidOf(line) })}
            </Button>
          ) : null}
        </span>
      ) : null}
      {line.owed > 0 && !line.may.print ? <span className="fw-owed-note">{t('who')}</span> : null}
      {line.toLook > 0 ? (
        <span className="fw-owed-note">{t('toLook', { count: line.toLook })}</span>
      ) : null}
      {line.toLook > 0 && line.may.look ? (
        <span className="fw-owed-acts">
          <Button size="sm" heldReason={held} onClick={() => onAction({ type: 'look', line })}>
            {model.busy === `${line.workOrderSizeId}.look` ? <Spinner size={14} /> : <Check size={14} aria-hidden />} {t('look', { count: line.toLook })}
          </Button>
          {line.may.print ? (
            <Button size="sm" variant="ghost" heldReason={held} aria-expanded={draft?.act === 'notGood'} onClick={() => onAction(draft?.act === 'notGood' ? { type: 'close' } : { type: 'open', line, act: 'notGood' })}>
              {t('notGood')}
            </Button>
          ) : null}
        </span>
      ) : null}
      {draft ? <Why line={line} draft={draft} held={held} onAction={onAction} /> : null}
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
          {t('looked', { count: look.quantity })} {[look.by, formatDayTime(look.at, { locale })].filter(Boolean).join(', ')}{' '}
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

/** Why, with one press: a label from elsewhere, or one that is printed again. How many is asked only of several; which ones, where each has its number. */
function Why({ line, draft, held, onAction }: { readonly line: OwedLine; readonly draft: ElsewhereDraft; readonly held: string | null; readonly onAction: (action: LabelsOwedAction) => void }) {
  const t = useT(LABELS_OWED_NS)
  const locale = useLocale()
  const again = draft.act === 'notGood'
  const most = again ? line.toLook : line.unlabelled
  const numbers = again && line.tracking === 'SERIAL' ? line.looks : []
  const quantity = numbers.length > 0 ? draft.serialIds.length || null : quantityOf(draft.quantity, most)
  const wrong = quantity === null ? t(numbers.length > 0 ? 'whichHeld' : 'howManyHeld', { count: most }) : null
  const send = (reason: string) => {
    if (held || quantity === null) return
    onAction(again ? { type: 'again', line, quantity, serialIds: draft.serialIds, reason } : { type: 'say', line, quantity, reason })
  }
  return (
    <div className="fw-owed-why" role="group" aria-label={t(again ? 'notGoodTitle' : 'whyTitle')}>
      {numbers.length > 1 ? (
        <>
          <b>{t('which')}</b>
          <span className="fw-owed-acts">
            {numbers.map(({ id, serial }) => {
              const on = draft.serialIds.includes(id)
              return (
                <FilterChip key={id} pressed={on} onClick={() => onAction({ type: 'draft', draft: { ...draft, serialIds: on ? draft.serialIds.filter((one) => one !== id) : [...draft.serialIds, id] } })}>
                  {serial}
                </FilterChip>
              )
            })}
          </span>
        </>
      ) : numbers.length === 0 && most > 1 ? (
        <Field label={t('howMany')} {...(wrong ? { error: wrong } : {})}>
          <Input inputMode="numeric" value={draft.quantity} onChange={(event) => onAction({ type: 'draft', draft: { ...draft, quantity: event.target.value } })} />
        </Field>
      ) : null}
      <b>{t(again ? 'notGoodTitle' : 'whyTitle')}</b>
      <span className="fw-owed-acts">
        {(again ? NOT_GOOD_REASONS : ELSEWHERE_REASONS).map(({ code, words }) => (
          <Button key={code} size="sm" heldReason={held ?? wrong} onClick={() => send(words.en)}>
            {words[locale === 'it' ? 'it' : 'en']}
          </Button>
        ))}
      </span>
      <span className="fw-owed-own">
        <Field label={t('own')}>
          <Input value={draft.reason} maxLength={REASON_MAX} onChange={(event) => onAction({ type: 'draft', draft: { ...draft, reason: event.target.value } })} />
        </Field>
        <Button size="sm" heldReason={held ?? wrong ?? (reasonHeld(draft.reason) ? t('reasonHeld') : null)} onClick={() => send(draft.reason.trim())}>
          {t(again ? 'printAgain' : 'save')}
        </Button>
      </span>
    </div>
  )
}
