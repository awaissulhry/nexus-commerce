'use client'

import { MoreHorizontal } from 'lucide-react'
import { EmptyState, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { AgeingRow } from '../../../receivables/api'
import { money } from '../../../_shared/model'

/** Who has not paid, one row for each customer: what is late, all that is open, "Send a list…". */
export function OwingList({ rows, problem, menuOf, mayPrice, onSendList, onRetry }: { readonly rows: readonly AgeingRow[] | null; readonly problem: string | null; readonly menuOf: (row: AgeingRow) => readonly MenuItemDef[]; readonly mayPrice: boolean; readonly onSendList?: (row: AgeingRow) => void; readonly onRetry?: () => void }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const locale = useLocale()
  if (problem) return <EmptyState title={t('owing.failed')} description={f(problem)} action={<Button size="sm" onClick={onRetry}>{f('common.retry')}</Button>} />
  if (!rows) return <p className="fw-fin-hint fw-ivd-more" role="status"><Spinner size={14} /> {t('side.reading')}</p>
  if (rows.length === 0) return <EmptyState title={t('owing.none')} description={t('owing.noneBody')} />
  return (
    <table className="fw-ivd-owing">
      <thead>
        <tr>
          <th scope="col">{t('owing.customer')}</th>
          {mayPrice && <th scope="col">{t('owing.late')}</th>}
          {mayPrice && <th scope="col">{t('owing.open')}</th>}
          <th scope="col">
            <span className="fw-ivd-hide">{t('owing.acts')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.company.id}|${row.customer.id}|${row.currency}`}>
            <th scope="row">
              <b>{row.customer.name}</b>
              <span className="fw-fin-hint">{(row.daysLate ?? 0) > 0 ? t('late.days', { count: row.daysLate! }) : t('owing.notLate')}</span>
            </th>
            {mayPrice && <td data-label={t('owing.late')} className={row.overdue ? 'is-late' : undefined}>{money(row.overdue, row.currency, locale)}</td>}
            {mayPrice && <td data-label={t('owing.open')}>{money(row.open, row.currency, locale)}</td>}
            <td>
              <span className="fw-ivd-acts">
                <Button size="sm" onClick={() => onSendList?.(row)}>
                  {t('owing.send')}
                </Button>
                <Menu label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('owing.more', { customer: row.customer.name }) }} items={[...menuOf(row)]} />
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
