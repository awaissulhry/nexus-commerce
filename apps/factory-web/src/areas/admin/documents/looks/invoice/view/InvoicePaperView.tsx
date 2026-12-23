'use client'

import { Card } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../../record-panels/i18n'
import type { InvoicePaper } from '../../api'
import { lookNameKey } from '../../model'
import '../../looks.css'

export interface InvoicePaperModel {
  readonly paper: InvoicePaper
  /** The words as typed, by column and line. */
  readonly words: InvoicePaper['paperWords']
  /** `open`, `drop`; null: nothing on its way. */
  readonly busy: string | null
  /** Why the last act failed (a message key). */
  readonly problem: string | null
  /** `account`: not saved, the words name a bank account that is not the company's. */
  readonly saved: 'saved' | 'saving' | 'failed' | 'account'
}

export interface InvoicePaperActions {
  onLook?: () => void
  onDrop?: () => void
  onWords?: (column: string, line: string, words: string) => void
  /** The field is left: what was typed is saved at once. */
  onWordsDone?: () => void
}

/** On a draft invoice: the look its paper gets, a look for this one alone, and the words of the look's own columns, line by line. */
export function InvoicePaperView({ model, actions }: { model: InvoicePaperModel; actions?: InvoicePaperActions }) {
  return (
    <WithMessages namespaces={['admin', 'admin-looks']}>
      <Paper model={model} actions={actions} />
    </WithMessages>
  )
}

function Paper({ model, actions }: { model: InvoicePaperModel; actions?: InvoicePaperActions }) {
  const t = useT('admin-looks')
  const ta = useT('admin')
  const locale = useLocale()
  const { paper, words, busy } = model
  const language = locale === 'it' ? 'it' : 'en'
  const { look } = paper
  return (
    <Card
      id="paper"
      className="fw-lk-paper"
      header={t('invoice.title')}
      headingLevel={2}
      headerAction={
        paper.mayChange ? (
          <span className="fw-lk-acts">
            {look?.own && (
              <Button size="sm" disabled={busy !== null} onClick={() => actions?.onDrop?.()}>
                {t('invoice.drop')}
              </Button>
            )}
            <Button size="sm" disabled={busy !== null} aria-busy={busy === 'open' || undefined} onClick={() => actions?.onLook?.()}>
              {t('invoice.change')}
            </Button>
          </span>
        ) : undefined
      }
    >
      <p className="fw-lk-shown">{look === null ? t('invoice.before') : look.own ? t('invoice.own') : t('invoice.look', { look: t(lookNameKey(look)), revision: look.revision })}</p>
      {paper.ownColumns.length > 0 && (
        <div className="fw-lk-own">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('invoice.line')}</th>
                {paper.ownColumns.map((column) => (
                  <th key={column.key} scope="col">
                    {nameOf(column.label, language)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paper.lineKeys.map((line, index) => (
                <tr key={line}>
                  <th scope="row">{paper.lineNames[index]}</th>
                  {paper.ownColumns.map((column) => (
                    <td key={column.key}>
                      <Input size="sm" value={words[column.key]?.[line] ?? ''} maxLength={200} readOnly={!paper.mayChange} aria-label={`${nameOf(column.label, language)}: ${paper.lineNames[index]}`} onChange={(event) => actions?.onWords?.(column.key, line, event.target.value)} onBlur={() => actions?.onWordsDone?.()} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fw-lk-shown" role="status">
            {model.saved === 'saving' ? t('kept.going') : model.saved === 'failed' ? t('kept.words') : model.saved === 'account' ? t('kept.account') : t('invoice.words')}
          </p>
        </div>
      )}
      {model.problem && (
        <p className="fw-lk-error" role="alert">
          {ta(model.problem)}
        </p>
      )}
    </Card>
  )
}

const nameOf = (label: { readonly it: string; readonly en: string }, language: 'it' | 'en'): string => label[language].trim() || label[language === 'it' ? 'en' : 'it'].trim()
