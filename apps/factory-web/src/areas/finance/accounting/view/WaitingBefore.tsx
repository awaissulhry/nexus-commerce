'use client'

import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { useAccountingWords } from '../checks/words'
import type { LockPanelModel } from '../view-model'

/**
 * What still waits before a month is locked: an earlier month that was jumped over, the files the accountant never got, supplier invoices
 * nobody said yes to, papers of the tax office, lines of the bank. It is said before the press and holds nothing; what holds a final close is
 * said by the close itself. A sentence with a page opens it beside this one, so nothing typed here is lost.
 */
export function WaitingBefore({ waiting, month }: { readonly waiting: LockPanelModel['waiting']; readonly month: string }) {
  const t = useAccountingWords()
  if (!waiting || waiting.rows.length === 0) return null
  return (
    <Banner tone="warning" title={t('waiting.title', { month })}>
      <ul className="fw-fac-list">
        {waiting.rows.map((row) => (
          <li key={row.key}>
            {row.href ? (
              <Link className="fw-fac-link" href={`${waiting.prefix}${row.href}`} target="_blank" rel="noopener noreferrer">
                {t(row.key, row.params)}
              </Link>
            ) : (
              t(row.key, row.params)
            )}
          </li>
        ))}
      </ul>
    </Banner>
  )
}
