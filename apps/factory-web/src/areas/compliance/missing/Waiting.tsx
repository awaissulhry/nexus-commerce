'use client'

import Link from 'next/link'
import { AlertTriangle, Clock } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import type { MissingPaper } from '@nexus/factory-domain/compliance/missing/rules'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { Missing, Paper } from './api'
import { NS } from './model'
import './missing.css'

/**
 * What the orders wait for, in one line each: "1 order waits for the CE certificate of Seed Jacket". For the board of Compliance, whose own
 * answer is about products and markets: a product can be ready for every market shown there while an order of another one stands still.
 */

export interface WaitingLine {
  readonly key: string
  readonly paper: MissingPaper
  readonly style: string
  /** Orders that wait, else the work orders. */
  readonly of: 'orders' | 'works'
  readonly count: number
  readonly urgency: Paper['urgency']
  readonly day: string | null
}

/** One line for each paper that somebody waits for, the most urgent first (the read's own order). */
export const waitingLines = (all: Pick<Missing, 'products'>): readonly WaitingLine[] => {
  const rank = { NOW: 0, SOON: 1, LATER: 2 } as const
  return all.products
    .filter((product) => product.ordersCount > 0 || product.workOrdersCount > 0)
    .flatMap((product) => product.papers.map((paper) => ({ key: `${product.style.id}|${paper.paper}`, paper: paper.paper, style: product.style.name, of: product.ordersCount > 0 ? ('orders' as const) : ('works' as const), count: product.ordersCount || product.workOrdersCount, urgency: paper.urgency, day: product.day })))
    .sort((a, b) => rank[a.urgency] - rank[b.urgency])
}

const SHOWN = 5

export function WaitingOrders({ lines, prefix }: { readonly lines: readonly WaitingLine[]; readonly prefix: string }) {
  const t = useT(NS)
  const locale = useLocale()
  const page = `${prefix}/compliance/status/missing`
  return (
    <>
      <ul className="fw-missing-papers-lines" aria-label={t('waiting.label')}>
        {lines.slice(0, SHOWN).map((line) => (
          <li key={line.key} className="fw-missing-papers-line">
            <span className="fw-missing-papers-icon" data-tone={line.urgency === 'NOW' ? 'danger' : 'warning'}>
              {line.urgency === 'NOW' ? <AlertTriangle size={18} aria-hidden /> : <Clock size={18} aria-hidden />}
            </span>
            <span className="fw-missing-papers-two">
              <strong>{t(`waiting.${line.of}`, { count: line.count, paper: t(`waiting.paper.${line.paper}`), style: line.style })}</strong>
              <span className="fw-missing-papers-hint">{[t(`urgency.${line.urgency}`), line.day ? t('needed', { day: formatDate(`${line.day}T12:00:00Z`, { locale }) }) : null].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="fw-missing-papers-acts">
              <Button size="sm" variant={line.urgency === 'NOW' ? 'primary' : 'secondary'} asChild>
                <Link href={page}>{t('waiting.go')}</Link>
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {lines.length > SHOWN ? (
        <p>
          <Link href={page}>{t('waiting.all', { count: lines.length })}</Link>
        </p>
      ) : null}
    </>
  )
}
