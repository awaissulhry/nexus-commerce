'use client'

import { Download, Eye, FileText, Send } from 'lucide-react'
import { EmptyState, PressableRow } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { Found } from '../api'
import type { FoundModel } from '../model'

export interface OrderPaper {
  readonly id: string
  readonly name: string
  readonly at: string
  /** Which group of the order's files it stands in, in words. */
  readonly group: string
  /** The invoice it is the paper of, when it is one: it can be mailed. */
  readonly invoiceId: string | null
}
export interface PapersModel extends FoundModel {
  /** The order whose papers are open. */
  readonly order: Found['orders'][number] | null
  readonly papers: readonly OrderPaper[] | null
  readonly papersProblem: string | null
  /** What is on its way: a file's id, or `zip`. */
  readonly busy: string | null
}

/** "Send me the papers of this order": found by any number, all papers of the order in one list, all as one file. */
export function PapersView({ model, mayMail, invoiceHref, onOrder, onLook, onSave, onMail, onAll }: { readonly model: PapersModel; readonly mayMail: boolean; readonly invoiceHref: (id: string) => string; readonly onOrder?: (id: string) => void; readonly onLook?: (paper: OrderPaper) => void; readonly onSave?: (paper: OrderPaper) => void; readonly onMail?: (paper: OrderPaper) => void; readonly onAll?: () => void }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const locale = useLocale()
  const { found, order } = model
  if (model.problem) return <EmptyState title={t('find.failed')} description={f(model.problem)} />
  if (!found) return <p className="fw-fin-hint fw-ivd-more" role="status"><Spinner size={14} /> {t('side.reading')}</p>
  if (found.orders.length === 0 && found.invoices.length === 0) return <EmptyState title={t('find.none', { q: model.q })} description={t('find.by')} />
  return (
    <div className="fw-ivd-found">
      {(found.orders.length > 1 || found.invoices.length > 0) && (
        <section aria-label={t('find.which')}>
          {found.orders.map((entry) => (
            <PressableRow
              key={entry.id}
              current={entry.id === order?.id}
              onClick={() => onOrder?.(entry.id)}
              label={
                <span className="fw-ivd-what">
                  <b>{entry.number}</b>
                  <span className="fw-fin-hint">{[entry.party.name, entry.customerRef ? t('find.theirs', { number: entry.customerRef }) : null, entry.found && entry.foundBy !== 'ORDER' ? t(entry.foundBy === 'DDT' ? 'find.byDdt' : 'find.byInvoice', { number: entry.found }) : null].filter(Boolean).join(' · ')}</span>
                </span>
              }
            />
          ))}
          {found.invoices.map((entry) => (
            <a key={entry.id} className="fw-ivd-row fw-fin-link" href={invoiceHref(entry.id)}>
              {f(`docType.${entry.docType}`)} {entry.number ?? '—'} · {entry.party.name}
            </a>
          ))}
          {found.more && <p className="fw-fin-hint fw-ivd-more">{t('find.more')}</p>}
        </section>
      )}
      {order && (
        <section aria-label={t('find.papersOf', { number: order.number })}>
          <div className="fw-ivd-group">
            <h2>{model.papers ? t('find.papers', { count: model.papers.length, number: order.number }) : t('find.papersOf', { number: order.number })}</h2>
            {(model.papers?.length ?? 0) > 1 && (
              <Button size="sm" disabled={model.busy !== null} aria-busy={model.busy === 'zip' || undefined} onClick={onAll}>
                <Download size={14} aria-hidden /> {t('find.all')}
              </Button>
            )}
          </div>
          {model.papersProblem ? (
            <EmptyState title={t('find.failed')} description={f(model.papersProblem)} />
          ) : !model.papers ? (
            <p className="fw-fin-hint fw-ivd-more" role="status"><Spinner size={14} /> {t('side.reading')}</p>
          ) : model.papers.length === 0 ? (
            <EmptyState title={t('find.noPapers')} />
          ) : (
            <ul className="fw-ivd-papers">
              {model.papers.map((paper) => (
                <li key={paper.id}>
                  <FileText size={16} aria-hidden />
                  <span className="fw-ivd-what">
                    <b>{paper.name}</b>
                    <span className="fw-fin-hint">
                      {paper.group} · {formatDate(paper.at, { locale })}
                    </span>
                  </span>
                  <span className="fw-ivd-acts">
                    <Button size="sm" aria-label={t('find.look', { name: paper.name })} disabled={model.busy !== null} onClick={() => onLook?.(paper)}>
                      <Eye size={14} aria-hidden />
                    </Button>
                    <Button size="sm" aria-label={t('find.save', { name: paper.name })} disabled={model.busy !== null} onClick={() => onSave?.(paper)}>
                      <Download size={14} aria-hidden />
                    </Button>
                    {mayMail && paper.invoiceId && (
                      <Button size="sm" aria-label={t('find.mail', { name: paper.name })} disabled={model.busy !== null} onClick={() => onMail?.(paper)}>
                        <Send size={14} aria-hidden />
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
