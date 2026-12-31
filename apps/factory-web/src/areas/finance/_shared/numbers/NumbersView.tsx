'use client'

import { Banknote, Clock3, FileText, ShoppingCart } from 'lucide-react'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { KpiTile, KpiTiles } from '../../../../lib/kpi-tile/KpiTile'
import { money } from '../model'
import type { MoneyNumbers, MoneySum } from './api'
import { useFirstReads } from '../../../../lib/stand-still/FirstRead'

const WAITING = [
  { tone: 'blue', icon: <FileText size={18} aria-hidden /> },
  { tone: 'red', icon: <Clock3 size={18} aria-hidden /> },
  { tone: 'emerald', icon: <Banknote size={18} aria-hidden /> },
  { tone: 'yellow', icon: <ShoppingCart size={18} aria-hidden /> },
] as const

/**
 * How the money stands, on top of Invoices and Money: what customers owe, what of it is late, what came in this month, what we must pay
 * this week. A press opens the list behind the number; a number the reader has no right to is not there. The page names the catalogue
 * `finance-desk` in its messages.
 */
export function NumbersView({ numbers, prefix }: { readonly numbers: MoneyNumbers | null; readonly prefix: string }) {
  const t = useT('finance-desk')
  const locale = useLocale()
  const first = useFirstReads(!numbers)
  // The whole page stands under them: while they are read their place is there.
  if (!numbers)
    return first ? (
      <KpiTiles>
        {WAITING.map(({ tone, icon }) => (
          <KpiTile key={tone} tone={tone} icon={icon} value="…" label="…" />
        ))}
      </KpiTiles>
    ) : null
  if (!numbers.owed && !numbers.cameIn && !numbers.toPay) return null
  // Sums are never added up across currencies: the biggest is the number, the others stand under it.
  const said = (sums: readonly MoneySum[], label: string): { value: string; label: string } => {
    const [first, ...rest] = sums
    return { value: money(first?.amount ?? 0, first?.currency ?? 'EUR', locale), label: [label, ...rest.map((row) => `+ ${money(row.amount, row.currency, locale)}`)].join(' · ') }
  }
  const { owed, cameIn, toPay } = numbers
  return (
    <KpiTiles label={t('numbers.label')}>
      {owed && <KpiTile tone="blue" icon={<FileText size={18} aria-hidden />} {...said(owed.sums, t('numbers.owed'))} href={`${prefix}/finance/invoices?tab=unpaid`} />}
      {owed && <KpiTile tone="red" icon={<Clock3 size={18} aria-hidden />} {...said(owed.late, owed.lateCustomers === 0 ? t('numbers.notLate') : t('numbers.late', { count: owed.lateCustomers }))} href={`${prefix}/finance/invoices?tab=unpaid&by=customer`} />}
      {cameIn && <KpiTile tone="emerald" icon={<Banknote size={18} aria-hidden />} {...said(cameIn.sums, t('numbers.cameIn'))} href={`${prefix}/finance/payments`} />}
      {toPay && <KpiTile tone="yellow" icon={<ShoppingCart size={18} aria-hidden />} {...said(toPay.sums, t('numbers.toPay'))} href={`${prefix}/finance/payables`} />}
    </KpiTiles>
  )
}
