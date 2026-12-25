'use client'

import { Printer } from 'lucide-react'
import { parseTerm } from '@nexus/factory-domain/views/filters/term'
import { Banner, EmptyState, SummaryTable } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { VALUATION_CATEGORIES, type Valuation, type ValuationRow } from '../../api'
import { basisPhrase, decimalText, methodPhrase, moneyText, orderedRows, reportNotes, unitCostText, type ReportsCan, type ValuationAddress } from '../../model'
import '../../reports.css'

/** SCR-239-print — the stock valuation on paper: one view model, nothing fetched. */
export interface ValuationPrintModel {
  /** Who printed it (said at the top with the time). */
  readonly person: string
  readonly company: string
  readonly can: ReportsCan
  readonly address: ValuationAddress
  readonly today: string
  readonly valuation: { readonly value: Valuation | null; readonly problem: string | null }
  /** When it was read (an instant). */
  readonly readAt: string | null
}

/**
 * Finance › Reports › Stock valuation (print) (design finance.reports tab:print, "a dated document for the accountant"):
 * the company, the day it is valued at, when it was read and by whom written at the top, the method and that it is to
 * confirm with the accountant, the totals by category, then the rows of each category (values only with the cost
 * grain). Opened in a new tab from the report's ⋯; the print stylesheet hides the Office frame, and the browser saves it
 * as a PDF.
 */
export function ValuationPrintView({ model }: { model: ValuationPrintModel }) {
  return (
    <WithMessages namespaces={['finance-reports', 'list-filters']}>
      <ValuationPrint model={model} />
    </WithMessages>
  )
}

function ValuationPrint({ model }: { model: ValuationPrintModel }) {
  const t = useT('finance-reports')
  const filterWords = useT('list-filters') // N33
  const locale = useLocale()
  const valuation = model.valuation.value
  const day = valuation?.asOfDay ?? model.address.asOf ?? model.today
  const dayText = formatDate(`${day}T12:00:00Z`, { locale })
  if (!model.can.view) {
    return (
      <article className="fw-frep-print">
        <EmptyState title={t('noAccess.title')} description={t('noAccess.body')} />
      </article>
    )
  }
  const method = valuation ? methodPhrase(valuation.methods) : null
  const rows = valuation ? orderedRows(valuation.rows, true) : []
  const cost = model.can.cost
  // N33: the paper names the fields that filter it, and the search.
  const filters = [...new Set(parseTerm(model.address.f).clauses.map((clause) => filterWords(`field.${clause.key}`)))]
  return (
    <article className="fw-frep-print">
      <header className="fw-frep-print-head">
        <h2 className="fw-frep-print-title">{t('print.title', { company: model.company, day: dayText })}</h2>
        <p className="fw-frep-muted">{model.readAt ? t('print.meta', { at: formatDateTime(model.readAt, { locale }), person: model.person }) : model.person}</p>
        {filters.length > 0 && <p className="fw-frep-muted">{t('print.filtered', { fields: filters.join(', ') })}</p>}
        {model.address.q && <p className="fw-frep-muted">{t('print.searched', { text: model.address.q })}</p>}
        {method && <p className="fw-frep-muted">{t(method.key)}</p>}
        <p className="fw-frep-muted">{t('method.accountant')}</p>
        {!cost && <p className="fw-frep-muted">{t('method.noCost')}</p>}
        <Button className="fw-frep-print-button" variant="secondary" onClick={() => window.print()} heldReason={valuation ? undefined : t('print.held')}>
          <Printer size={14} aria-hidden /> {t('print.button')}
        </Button>
      </header>
      {model.valuation.problem ? (
        <Banner tone="danger" title={t('list.failed')}>
          {t(model.valuation.problem)}
        </Banner>
      ) : !valuation ? (
        <p className="fw-frep-muted" role="status">
          <Spinner size={14} /> {t('common.loading')}
        </p>
      ) : rows.length === 0 ? (
        <EmptyState title={t('list.empty.title')} description={t('list.empty.body', { day: dayText })} />
      ) : (
        <>
          <section className="fw-frep-print-section" aria-label={t('totals.title')}>
            <SummaryTable
              label={t('totals.title')}
              columns={cost ? [t('col.category'), t('totals.rows'), t('col.value')] : [t('col.category'), t('totals.rows')]}
              align={cost ? [undefined, 'right', 'right'] : [undefined, 'right']}
              rows={[
                // owr-gh-s2-nl-finance (V03-P19): a category with no rows takes the report's currency ("€ 0", never "0.00").
                ...valuation.categories.map((entry) => ({ id: entry.category, cells: cost ? [t(`category.${entry.category}`), String(entry.rows), moneyText(entry.value ?? null, entry.currency ?? valuation.currency, locale)] : [t(`category.${entry.category}`), String(entry.rows)] })),
                { id: 'total', cells: cost ? [t('totals.total'), String(valuation.rows.length), moneyText(valuation.value ?? null, valuation.currency, locale)] : [t('totals.total'), String(valuation.rows.length)] },
              ]}
            />
            {reportNotes(valuation, model.can).map((note) => (
              <p key={note.key} className="fw-frep-muted">
                {t(note.key, { ...note.params, residue: moneyText(valuation.residue ?? null, valuation.currency, locale) })}
              </p>
            ))}
          </section>
          {VALUATION_CATEGORIES.map((category) => {
            const mine = rows.filter((row) => row.category === category)
            if (mine.length === 0) return null
            return (
              <section key={category} className="fw-frep-print-section" aria-label={t(`category.${category}`)}>
                <h2 className="fw-frep-h2">{t(`category.${category}`)}</h2>
                <SummaryTable
                  // gh-b-21 (VS4): on a phone each row a block, each cell under its column's name (as the health print and the check register); paper keeps the table
                  stackOnPhone
                  label={t(`category.${category}`)}
                  density="compact"
                  columns={[t('col.item'), t('col.lot'), t('col.site'), t('col.quantity'), ...(cost ? [t('col.value'), t('col.unitCost')] : []), t('col.basis')]}
                  align={[undefined, undefined, undefined, 'right', ...(cost ? (['right', 'right'] as const) : []), undefined]}
                  // owr-gh-s2-nl-finance (V03-P19): equal shares broke "Work in progress · SEED- / WO-0001" in a narrow Item column while
                  // Lot and Site had room — the item takes the room its code and name need.
                  widths={cost ? ITEM_WIDTHS_COST : ITEM_WIDTHS}
                  rows={mine.map((row) => ({ id: `${row.site.id}|${row.item?.id ?? row.workOrder?.id}|${row.colour?.id ?? ''}|${row.lot?.id ?? ''}`, cells: printCells(row, cost, t, locale, valuation.currency) }))}
                />
              </section>
            )
          })}
        </>
      )}
    </article>
  )
}

/** owr-gh-s2-nl-finance (V03-P19): the item tables' columns — Item, Lot, Site, On hand, (Value, Cost per unit,) What the value rests on. */
const ITEM_WIDTHS_COST: readonly string[] = ['27%', '14%', '6%', '11%', '10%', '10%', '22%']
const ITEM_WIDTHS: readonly string[] = ['34%', '18%', '8%', '14%', '26%']

/** `currency`: the report's, for a row that has none (owr-gh-s2-nl-finance V03-P19: "0.00" beside "€ 603"). */
function printCells(row: ValuationRow, cost: boolean, t: ReturnType<typeof useT>, locale: ReturnType<typeof useLocale>, currency: string | null): string[] {
  const basis = basisPhrase(row)
  const item = row.workOrder ? t('row.wip', { number: row.workOrder.number }) : row.item ? `${row.item.code} · ${row.item.name}${row.colour ? ` · ${row.colour.code}` : ''}` : '—'
  const quantity = row.quantity === null ? '—' : `${decimalText(row.quantity, locale)} ${row.uom ?? ''}`.trim()
  return [
    item,
    row.lot?.code ?? '—',
    row.site.code,
    quantity,
    ...(cost ? [moneyText(row.value ?? null, row.currency ?? currency, locale), row.workOrder ? '—' : unitCostText(row.unitCost ?? null, row.currency, locale)] : []),
    `${row.methods.length > 0 ? row.methods.map((method) => t(`basis.method.${method}`)).join(' · ') : t(basis.key, basis.params)}${row.dependsOnMethod ? ` (${t('row.dependsOnMethod')})` : ''}`,
  ]
}
