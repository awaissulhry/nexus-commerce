'use client'

import { Banner, KeyValue, SummaryTable, type SummaryTableAlign } from '@nexus/ui/components'
import { PrintSection, PrintView } from '@nexus/ui/patterns/print-view/index'
import { Spinner } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
// gh-b-23 (VS9): a print page without its right is the refusal alone (no Print, no "Printed by").
import { PrintRefused } from '../../../../../lib/print-page/PrintPageState'
import { BACKLOG_HORIZONS, type Backlog, type Headline, type Intake, type Returns } from '../../api'
// B-TH-235: the request figure on paper.
import { REQUEST_FIGURES, type Requests } from '../../api'
import { requestGroupName } from '../../model'
import { backlogWeekLabel, bucketLabel, countText, groupName, pctText, reasonWords, valueText, workingTime, type ReportsCan } from '../../model'
import { usePrintedWhen } from '../../../../../lib/session/printed-when'
import { sized } from '../../../../../lib/size'
import '../../reports.css'

/** The styles printed by the returns (the most returned first). */
export const PRINT_GROUPS = 30

/** SCR-427 — Sales reports on paper or as a PDF (design tab:print): one view model, nothing fetched. */
export interface ReportsPrintModel {
  person: string
  at: string
  company: string
  can: ReportsCan
  range: { from: string; to: string }
  /** The report's page (the strip's way back). */
  back: string
  headline: Headline | null
  intake: Intake | null
  backlog: Backlog | null
  returns: Returns | null
  /** B-TH-235: the requests received, quoted and ordered (absent: not read; `all` null: not in the role). */
  requests?: Requests | null
  /** A message key (sales-reports) of the part that failed. */
  problem: string | null
}

/**
 * The monthly sales review on paper (design tab:print, "Print stylesheet of the current view with filters written at the top"):
 * the company, the period, the intake's buckets and split, the backlog's rows and the day it was printed on top; then the five
 * numbers, the order intake (each bucket, each group of the split), the backlog by promise week (each week, each customer or
 * style by horizon) and the return reasons (each reason, the most returned styles by size). Amounts only with the price grain.
 */
export function ReportsPrintView({ model }: { model: ReportsPrintModel }) {
  return (
    <WithMessages namespaces={['sales-reports']}>
      <Print model={model} />
    </WithMessages>
  )
}

function Print({ model }: { model: ReportsPrintModel }) {
  const t = useT('sales-reports')
  const locale = useLocale()
  const ds = useDsWords()
  const printed = usePrintedWhen()
  const day = (date: string | null) => (date ? formatDate(`${date}T12:00:00Z`, { locale }) : '—')
  const { headline, intake, backlog, returns } = model
  const ready = !!headline && !!intake && !!backlog && !!returns
  const filters = [
    { label: t('print.period'), value: `${day(model.range.from)} – ${day(model.range.to)}` },
    ...(intake ? [{ label: t('print.intake'), value: `${t(`intake.byOption.${intake.by}`)} · ${t(`intake.splitOption.${intake.split}`)}` }] : []),
    ...(backlog ? [{ label: t('print.backlog'), value: `${t(`backlog.byOption.${backlog.by}`)} · ${t('print.backlogOn', { day: day(backlog.today) })}` }] : []),
  ]
  const price = !!headline?.sight.values
  const pieces = (count: number) => t('common.pieces', { count })
  const long = { earlier: (to: string) => t('backlog.earlier', { day: day(to) }), later: (from: string) => t('backlog.later', { day: day(from) }), none: t('backlog.none') }
  const time = workingTime(headline?.quotes?.medianAnswerMinutes ?? null, locale)
  if (!model.can.view) return <PrintRefused title={t('noAccess.title')} body={t('noAccess.body')} back={{ href: model.back, label: t('print.back') }} />
  return (
    <PrintView
      title={t('print.title')}
      meta={[model.company]}
      printedAt={printed(model.at)}
      printedBy={model.person}
      filters={filters}
      printHeld={ready ? null : t('print.held')}
      back={{ href: model.back, label: t('print.back') }}
      labels={ds.printView}
    >
      {model.problem ? (
        <Banner tone="danger" title={t('print.failed')}>
          {t(model.problem)}
        </Banner>
      ) : !ready ? (
        <p className="fw-slr-hint" role="status">
          <Spinner size={14} /> {t('common.loading')}
        </p>
      ) : (
        <>
          <PrintSection title={t('section.strip')}>
            <KeyValue
              columns={3}
              items={[
                { label: t('strip.intake'), value: headline!.intake ? (price ? valueText(headline!.intake, locale) : pieces(headline!.intake.pieces)) : t('strip.notInRole'), hint: headline!.intake ? t('strip.intakeHint', { orders: countText(headline!.intake.orders, locale), pieces: countText(headline!.intake.pieces, locale) }) : undefined },
                { label: t('strip.backlog'), value: headline!.backlog ? (price ? valueText(headline!.backlog, locale) : pieces(headline!.backlog.pieces)) : t('strip.notInRole'), hint: headline!.backlog ? t('strip.backlogHint', { pieces: countText(headline!.backlog.pieces, locale), late: countText(headline!.backlog.late, locale) }) : undefined },
                { label: t('strip.winRate'), value: headline!.quotes ? pctText(headline!.quotes.winRatePct, locale) : t('strip.notInRole') },
                { label: t('strip.speed'), value: headline!.quotes ? (time ? t(`time.${time.unit}`, { value: time.value }) : '—') : t('strip.notInRole') },
                { label: t('strip.returnRate'), value: headline!.returns ? pctText(headline!.returns.returnRatePct, locale) : t('strip.notInRole') },
              ]}
            />
            <p className="fw-slr-print-note">{t('strip.definition')}</p>
          </PrintSection>
          <PrintSection title={t('section.intake')}>
            {intake!.all.orders === 0 ? (
              <p>{t('intake.empty')}</p>
            ) : (
              <>
                <SummaryTable
                  align={FIGURES_RIGHT}
                  label={t('intake.bucketsLabel')}
                  widths={['30%']}
                  columns={[t(`intake.byOption.${intake!.by}`), t('intake.col.orders'), t('intake.col.pieces'), ...(price ? [t('intake.col.value')] : [])]}
                  rows={[
                    ...intake!.buckets.map((bucket) => ({ id: bucket.key, cells: [bucketLabel(bucket, locale), countText(bucket.figures.orders, locale), countText(bucket.figures.pieces, locale), ...(price ? [valueText(bucket.figures, locale)] : [])] })),
                    { id: 'all', cells: [<strong key="a">{t('print.total')}</strong>, countText(intake!.all.orders, locale), countText(intake!.all.pieces, locale), ...(price ? [valueText(intake!.all, locale)] : [])] },
                  ]}
                />
                {intake!.split !== 'none' ? (
                  <SummaryTable
                    align={FIGURES_RIGHT}
                    label={t('intake.tableLabel', { split: t(`intake.splitOption.${intake!.split}`) })}
                    widths={['40%']}
                    columns={[t(`intake.col.${intake!.split}`), t('intake.col.orders'), t('intake.col.pieces'), ...(price ? [t('intake.col.value')] : [])]}
                    rows={intake!.groups.map((group) => ({ id: group.key, cells: [groupName(group, { none: t(`intake.none.${intake!.split}`), fees: t('intake.fees') }), countText(group.figures.orders, locale), countText(group.figures.pieces, locale), ...(price ? [valueText(group.figures, locale)] : [])] }))}
                  />
                ) : null}
                <p className="fw-slr-print-note">{t('intake.definition')}</p>
              </>
            )}
          </PrintSection>
          {/* B-TH-235: the request figure on paper — the same counts as the screen, by period and by customer. */}
          {model.requests ? <RequestsPrint answer={model.requests} /> : null}
          <PrintSection title={t('section.backlog')}>
            {backlog!.all.pieces === 0 ? (
              <p>{t('backlog.empty')}</p>
            ) : (
              <>
                <SummaryTable
                  align={FIGURES_RIGHT}
                  label={t('backlog.weeksLabel')}
                  widths={['34%']}
                  columns={[t('backlog.col.week'), t('backlog.series.pieces'), t('backlog.series.late'), ...(price ? [t('backlog.col.value')] : [])]}
                  rows={backlog!.weeks.map((week) => ({ id: week.key, cells: [backlogWeekLabel(week, locale, long), countText(week.figures.pieces, locale), countText(week.figures.late, locale), ...(price ? [valueText(week.figures, locale)] : [])] }))}
                />
                <SummaryTable
                  // gh-b-21 (VS4): on a phone each row a block, each cell under its column's name (as the health print and the check register); paper keeps the table
                  stackOnPhone
                  align={FIGURES_RIGHT}
                  label={t('backlog.tableLabel', { by: t(`backlog.byOption.${backlog!.by}`) })}
                  widths={['28%']}
                  columns={[t(`backlog.col.${backlog!.by}`), ...BACKLOG_HORIZONS.map((horizon) => t(`backlog.horizon.${horizon}`)), t('backlog.col.total'), ...(price ? [t('backlog.col.value')] : [])]}
                  rows={backlog!.groups.map((group) => ({ id: group.key, cells: [[group.code, group.name].filter(Boolean).join(' · '), ...BACKLOG_HORIZONS.map((horizon) => countText(group.horizons[horizon], locale)), countText(group.figures.pieces, locale), ...(price ? [valueText(group.figures, locale)] : [])] }))}
                />
                <p className="fw-slr-print-note">{t('backlog.definition')}</p>
              </>
            )}
          </PrintSection>
          <PrintSection title={t('section.returns')}>
            {returns!.all.pieces === 0 ? (
              <p>{t('returns.empty')}</p>
            ) : (
              <>
                <SummaryTable
                  align={FIGURES_RIGHT}
                  label={t('returns.byReason')}
                  widths={['40%']}
                  columns={[t('drill.col.reason'), t('drill.col.pieces'), t('returns.col.returns'), ...(price ? [t('drill.col.credited')] : [])]}
                  rows={returns!.reasons.map((reason) => ({ id: reason.key, cells: [reasonWords(reason, locale), countText(reason.figures.pieces, locale), countText(reason.figures.returns, locale), ...(price ? [valueText(reason.figures, locale)] : [])] }))}
                />
                {returns!.heatmap.styles.length > 0 ? (
                  <SummaryTable
                    stackOnPhone
                    align={FIGURES_RIGHT}
                    label={t('returns.heatTitle')}
                    widths={['30%']}
                    columns={[t('drill.col.style'), ...returns!.heatmap.sizes.map((size) => (size === 'none' ? t('returns.noSize') : sized(size)))]}
                    rows={returns!.heatmap.styles.slice(0, PRINT_GROUPS).map((style, row) => ({ id: style.key, cells: [`${style.code} · ${style.name}`, ...returns!.heatmap.cells[row]!.map((value) => (value === null ? '—' : countText(value, locale)))] }))}
                  />
                ) : null}
                <p className="fw-slr-print-note">{[t('returns.printRate', { rate: pctText(returns!.returnRatePct, locale), shipped: returns!.shipped === null ? '—' : countText(returns!.shipped, locale) }), t('returns.definition'), t('returns.noGroups')].join(' ')}</p>
              </>
            )}
          </PrintSection>
        </>
      )}
    </PrintView>
  )
}

/**
 * gh-s1-visual (glitch hunt 12-07, V03-P31): every print table names its row first and counts after it — the counts all sit right
 * under their heads (the table's own rule put only the last column right: "Orders" left, "Value" right in one table).
 */
const FIGURES_RIGHT: ReadonlyArray<SummaryTableAlign | undefined> = Array.from({ length: 64 }, (_, index) => (index === 0 ? undefined : 'right'))

// ── B-TH-235: requests received, quoted and ordered (the screen's every number opens Incoming; paper says the counts) ──────────
function RequestsPrint({ answer }: { answer: Requests }) {
  const t = useT('sales-reports')
  const locale = useLocale()
  const rate = (pct: string | null) => (pct === null ? '—' : pctText(pct, locale))
  const cells = (figures: Requests['buckets'][number]['figures']) => [...REQUEST_FIGURES.map((figure) => countText(figures[figure], locale)), rate(figures.orderedPct)]
  const columns = [...REQUEST_FIGURES.map((figure) => t(`requests.figure.${figure}`)), t('requests.col.orderedPct')]
  return (
    <PrintSection title={t('requests.title')}>
      {answer.all === null ? (
        <p>{t('requests.outside')}</p>
      ) : answer.all.received === 0 ? (
        <p>{t('requests.empty')}</p>
      ) : (
        <>
          <SummaryTable
            stackOnPhone
            align={FIGURES_RIGHT}
            label={t(`requests.by.${answer.by}`)}
            widths={['22%']}
            columns={[t(`requests.col.${answer.by}`), ...columns]}
            rows={[
              ...answer.buckets.map((bucket) => ({ id: bucket.key, cells: [bucketLabel(bucket, locale), ...cells(bucket.figures)] })),
              { id: 'all', cells: [<strong key="a">{t('print.total')}</strong>, ...cells(answer.all)] },
            ]}
          />
          <SummaryTable
            stackOnPhone
            align={FIGURES_RIGHT}
            label={t('requests.byCustomer')}
            widths={['22%']}
            columns={[t('requests.col.customer'), ...columns]}
            rows={answer.groups.map((group) => ({ id: group.key, cells: [requestGroupName(group, t('requests.prospects')), ...cells(group.figures)] }))}
          />
          <p className="fw-slr-print-note">{[t('requests.definition'), answer.more > 0 ? t('common.moreGroups', { count: answer.more }) : null].filter(Boolean).join(' ')}</p>
        </>
      )}
    </PrintSection>
  )
}

