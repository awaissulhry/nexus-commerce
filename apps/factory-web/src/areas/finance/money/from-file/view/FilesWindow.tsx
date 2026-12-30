'use client'

import { FileUp, Plus, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Pill, SegmentedControl, Spinner } from '@nexus/ui/primitives'
import { DateField, FileDropzone } from '../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { dayInstant, money } from '../../../_shared/model'
import type { FileRow } from '../api'
import { asksOurs, comesIn, countOf, hereAlready, newOnes, notices, openOf, oursOf, oursWaits, oursWhy, senderOf, staysForOther, staysOut, whyWords, type OursAnswers } from '../model'
import '../../../_shared/finance.css'
import '../from-file.css'

export interface FilesState {
  readonly phase: 'pick' | 'reading' | 'seen' | 'taking'
  /** Asked for the new ones of the tax office, and there is no link to it: the files are the way. */
  readonly noLink: boolean
  readonly rows: readonly FileRow[]
  /** Taken out by the person, by their key. */
  readonly removed: readonly string[]
  /** What was answered to "Is it ours?". */
  readonly ours: OursAnswers
  readonly reading: { readonly done: number; readonly of: number } | null
  /** The day they came to us. */
  readonly day: string
  /** That month is closed softly: it goes in with a reason. */
  readonly lock: { readonly reason: string } | null
  /** Who may add a new supplier, when this person may not. */
  readonly who: readonly string[]
  readonly problem: 'lost' | 'forbidden' | 'other' | null
}

export interface FilesWindowProps {
  readonly model: FilesState
  readonly today: string
  readonly onFiles: (files: File[]) => void
  readonly onMore: () => void
  readonly onOut: (key: string) => void
  readonly onOurs: (sender: string, answer: 'YES' | 'NO') => void
  readonly onDay: (day: string) => void
  readonly onReason: (reason: string) => void
  readonly onTake: () => void
  readonly onClose: () => void
}

/** Suppliers' invoices from their files: what comes in with one press, what stays out and why. Draws only. */
export function FilesWindow({ model, today, onFiles, onMore, onOut, onOurs, onDay, onReason, onTake, onClose }: FilesWindowProps) {
  const t = useT('finance-money')
  const locale = useLocale()
  const { rows, phase } = model
  const inside = comesIn(rows)
  const out = staysOut(rows)
  const count = countOf(rows, model.ours)
  const suppliers = newOnes(rows, model.ours)
  const here = hereAlready(rows)
  const papers = notices(rows)
  const busy = phase === 'reading' || phase === 'taking'
  const held = phase === 'reading' ? t('file.reading') : model.lock && model.lock.reason.trim().length < 3 ? t('in.lock.need') : oursWaits(rows, model.ours) ? t('ours.need') : null
  return (
    <WindowShell
      open
      onClose={onClose}
      width={760}
      icon={FileUp}
      tone="blue"
      title={t('file.title')}
      subtitle={t('file.sub')}
      closeHeld={phase === 'taking' ? t('file.busy') : null}
      act={count > 0 ? { words: t('file.take', { count }), onAct: onTake, busy: phase === 'taking', held } : null}
      leave={count > 0 ? false : undefined}
    >
      <div className="fw-iff">
        {model.problem && <Banner tone="danger" title={t(`file.problem.${model.problem}`)} />}
        {model.noLink && phase === 'pick' && <Banner tone="info" title={t('file.noLink')}>{t('file.noLinkHow')}</Banner>}
        {/* No kind and no size here: the area would turn away all of them for one. Each file is said for what it is, and the others go on. */}
        {phase === 'pick' && <FileDropzone multiple onFiles={onFiles} hint={t('file.hint')} />}
        {phase === 'reading' && (
          <p className="fw-fin-hint" role="status">
            <Spinner size={14} /> {model.reading && model.reading.of > 1 ? t('file.readingOf', { done: model.reading.done, of: model.reading.of }) : t('file.reading')}
          </p>
        )}
        {inside.length > 0 && (
          <section aria-label={t('file.in', { count })}>
            <h3 className="fw-iff-head">{t('file.in', { count })}</h3>
            <ul className="fw-iff-rows">
              {inside.map((row) => (
                <li key={row.key} className="fw-iff-row">
                  <span className="fw-iff-who">
                    <b>{row.sender?.name ?? row.name}</b>
                    {row.state === 'NEW' && (!row.maybe || oursOf(row, model.ours) === 'NO') && <Pill tone="info">{row.known ? t('file.newKnown', { name: row.known.name }) : t('file.new')}</Pill>}
                  </span>
                  <span className="fw-iff-what">
                    {openOf(row).map((invoice) => (
                      <span key={`${invoice.number}-${invoice.day}`} className="fw-iff-one">
                        <span>{t(invoice.kind === 'CREDIT_NOTE' ? 'new.credit' : 'new.invoice', { number: invoice.number, day: formatDate(dayInstant(invoice.day), { locale }) })}</span>
                        {typeof invoice.amount === 'number' && <span className="fw-iff-sum">{money(invoice.amount, invoice.currency, locale)}</span>}
                      </span>
                    ))}
                  </span>
                  <Button size="sm" variant="quiet" aria-label={t('file.out', { name: row.sender?.name ?? row.name, number: openOf(row).map((invoice) => invoice.number).join(', ') })} disabled={busy} onClick={() => onOut(row.key)}>
                    <X size={14} aria-hidden />
                  </Button>
                  {row.maybe && asksOurs(rows, row) && (
                    <div className="fw-iff-ours">
                      <p>
                        <b>{t('ours.ask', { name: row.maybe.name })}</b> <span className="fw-fin-hint">{t(oursWhy(row, row.maybe).key, oursWhy(row, row.maybe).params)}</span>
                      </p>
                      <SegmentedControl
                        size="sm"
                        ariaLabel={t('ours.ask', { name: row.maybe.name })}
                        disabled={busy}
                        value={oursOf(row, model.ours) ?? ''}
                        onChange={(value) => onOurs(senderOf(row), value === 'YES' ? 'YES' : 'NO')}
                        options={[{ value: 'YES', label: t('ours.yes'), disabled: !row.maybe.may }, { value: 'NO', label: t('ours.no') }]}
                      />
                      {!row.maybe.may && <span className="fw-fin-hint">{t('ours.notYou')} {staysForOther(row, model.ours) && t('ours.staysOut')}</span>}
                      {oursOf(row, model.ours) && <span className="fw-fin-hint">{oursOf(row, model.ours) === 'YES' ? t('ours.then', { number: row.sender?.taxNumber ?? '' }) : t('ours.thenNew')}</span>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {suppliers.length > 0 && <p className="fw-fin-hint">{t('file.newOnes', { count: suppliers.length })}</p>}
          </section>
        )}
        {phase !== 'pick' && here > 0 && <p className="fw-fin-hint">{t('file.here', { count: here })}</p>}
        {out.length > 0 && (
          <section aria-label={t('file.stay', { count: out.length })}>
            <h3 className="fw-iff-head">{t('file.stay', { count: out.length })}</h3>
            <ul className="fw-iff-rows">
              {out.map((row) => {
                const why = whyWords(row, model.who)
                return (
                  <li key={row.key} className="fw-iff-no">
                    <b>{row.sender?.name && row.invoices.length > 0 ? `${row.sender.name} · ${row.invoices.map((invoice) => invoice.number).join(', ')}` : row.name}</b>
                    <span>{t(why.key, why.params)}</span>
                    {(row.zip !== null || (row.sender?.name && row.invoices.length > 0)) && <span className="fw-fin-hint">{[row.sender?.name && row.invoices.length > 0 ? row.name : null, row.zip].filter(Boolean).join(' · ')}</span>}
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {phase !== 'pick' && papers > 0 && <p className="fw-fin-hint">{t('file.papers', { count: papers })}</p>}
        {inside.length > 0 && (
          <Field label={t('file.day')} hint={t('file.dayHint')}>
            <DateField value={model.day} onChange={(value) => value && onDay(value)} max={today} disabled={busy} aria-label={t('file.day')} />
          </Field>
        )}
        {model.lock && (
          <Field label={t('in.lock.label')} hint={t('in.lock.hint')}>
            <Input value={model.lock.reason} onChange={(event) => onReason(event.target.value)} maxLength={500} autoComplete="off" autoFocus />
          </Field>
        )}
        {phase === 'seen' && (
          <div>
            <Button size="sm" variant="quiet" onClick={onMore}>
              <Plus size={14} aria-hidden /> {t('file.more')}
            </Button>
          </div>
        )}
      </div>
    </WindowShell>
  )
}
