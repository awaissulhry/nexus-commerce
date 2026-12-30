'use client'

import { unitShort } from '@nexus/factory-domain/product/units/words'
import { Card, SummaryTable } from '@nexus/ui/components'
import { Tag } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { WorkOrder } from '../../../_shared/api'
import { quantityText } from '../../../_shared/model'
import type { WorkOrderRecordActions, WorkOrderRecordModel } from '../record-model'
import { PartState } from './WorkOrderRecordView'
import { DAILY_NAMESPACE, readinessView } from '../../daily/model'
import { PrintButton, ReadinessPill, ReserveLeather } from '../../daily/view/DailyParts'
// B-W2b-130: Leather (wo-leather W2b: the shade lots and the one shade lot rule).
import { LeatherPanel } from '../leather/view/LeatherPanel'
// B-W2b-320 (wo-materials "Substitute… (W2b)"): the warehouse's Use a substitute.
import { WorkOrderSubstitute } from '../../materials/substitute/WorkOrderSubstitute'
import { GiveAllAnswer, GiveAllButton } from '../../../../warehouse/stock-now/give-all/view/GiveAll'

/**
 * Materials (design wo-leather, wo-materials; MES-005, SCM-215): what the work order plans per material and colour
 * (waste included, in the base unit), what the ledger issued to it net of returns, and the balance; with the pick list
 * (inventory.issue) — usable stock at the site, stock there that may not be issued and why (Cr VI pending, quality
 * hold …), and what the work order holds per lot and hide. The floor gives by scan; here one press gives all that needs no choice. No cost.
 * B-W2b-130: the Leather panel first (each leather's shade lots and the one shade lot rule, SCM-206).
 */
export function MaterialsTab({ workOrder, model, actions }: { workOrder: WorkOrder; model: WorkOrderRecordModel; actions?: WorkOrderRecordActions }) {
  const t = useT('production')
  const locale = useLocale()
  const q = (value: string) => quantityText(value, locale)
  const materials = workOrder.spec.materials
  // B-W2a-46: the readiness word per material (wo-materials), Reserve leather… (wo-leather, the Find hides dialog), Print pick list.
  const tw = useT(DAILY_NAMESPACE)
  const daily = model.daily ?? null
  const readiness = readinessView(workOrder, model.check.value, daily?.readiness?.value ?? null)
  const wordOf = (itemId: string, itemColourId: string | null) => readiness?.materials.find((entry) => entry.itemId === itemId && (entry.itemColourId ?? null) === itemColourId) ?? null
  const needs = Boolean(model.pick?.value?.workOrder.issuable && model.pick.value.lines.some((line) => !line.covered))
  return (
    <div className="fw-pr-stack">
      {model.leather && <LeatherPanel model={{ prefix: model.prefix, read: model.leather }} onRetry={() => actions?.onRetryPart?.('leather')} />}
      <Card padded className="fw-pr-card">
        <div className="fw-pr-card-head">
          <h2 className="fw-pr-h2">{t('materials.planned')}</h2>
          <span className="fw-pr-actions">
            <span className="fw-pr-hint">{workOrder.spec.frozen ? t('materials.frozen') : t('materials.wouldFreeze')}</span>
            {model.substitute && <WorkOrderSubstitute model={model.substitute} prefix={model.prefix} actions={actions?.substitute} />}
            {/* F-PR-06: the same Reserve leather… as on Cutting & bundles' hides. */}
            {daily && <ReserveLeather workOrder={workOrder} daily={daily} actions={actions?.daily} />}
            {model.giveAll && <GiveAllButton model={model.giveAll} needs={needs} actions={actions?.giveAll} />}
          </span>
        </div>
        {model.giveAll && <GiveAllAnswer model={model.giveAll} siteId={workOrder.siteId} prefix={model.prefix} actions={actions?.giveAll} />}
        {materials.length === 0 ? (
          <p className="fw-pr-hint">{t('materials.none')}</p>
        ) : (
          <div className="fw-pr-table">
            <SummaryTable
              label={t('materials.planned')}
              stackOnPhone
              columns={[t('materials.col.material'), t('materials.col.colour'), t('materials.col.planned'), t('materials.col.issued'), t('materials.col.balance'), tw('readiness.column')]}
              align={[undefined, undefined, 'right', 'right', 'right', undefined]}
              widths={['32%', '10%', '14%', '14%', '14%', '16%']}
              rows={materials.map((material) => ({
                id: `${material.itemId}:${material.itemColourId ?? ''}`,
                cells: [
                  <span key="m" className="fw-pr-cell">
                    <span className="fw-pr-ellipsis">{material.itemCode}</span>
                    <span className="nds-summary-sub">{material.itemName}</span>
                  </span>,
                  material.colourCode ?? '—',
                  `${q(material.planned)} ${unitShort(material.baseUom, locale)}`,
                  `${q(material.issued)} ${unitShort(material.baseUom, locale)}`,
                  // A whole hide may be more than the plan: nothing is left to give then.
                  `${q(material.balance.startsWith('-') ? '0' : material.balance)} ${unitShort(material.baseUom, locale)}`,
                  (() => {
                    const word = wordOf(material.itemId, material.itemColourId ?? null)
                    return word ? <ReadinessPill key="r" word={word.word} date={word.date} /> : <span key="r">{tw(readiness ? 'readiness.notPlannedShort' : 'readiness.unknown')}</span>
                  })(),
                ],
              }))}
            />
          </div>
        )}
      </Card>
      {daily && model.pick?.value && (
        <div className="fw-pr-actions">
          <PrintButton what="pick" actions={actions?.daily} />
        </div>
      )}
      {model.pick === null ? (
        <p className="fw-pr-hint">{t('materials.noPick')}</p>
      ) : workOrder.status === 'DRAFT' ? (
        <p className="fw-pr-hint">{t('materials.pickAfterRelease')}</p>
      ) : !model.pick.value ? (
        <PartState label={t('materials.pick')} problem={model.pick.problem} onRetry={() => actions?.onRetryPart?.('pick')} />
      ) : (
        <div className="fw-pr-cards">
          {model.pick.value.lines.map((line) => (
            <Card key={`${line.itemId}:${line.itemColourId ?? ''}`} padded className="fw-pr-card">
              <div className="fw-pr-card-head">
                <h3 className="fw-pr-h3">
                  {line.itemCode}
                  {line.colourCode ? ` · ${line.colourCode}` : ''}
                </h3>
                <Tag tone={line.covered ? 'success' : 'warning'}>{line.covered ? t('materials.covered') : t('materials.toIssue', { quantity: q(line.toIssue), uom: unitShort(line.baseUom, locale) })}</Tag>
              </div>
              <p className="fw-pr-hint">{t('materials.usable', { quantity: q(line.usable.onHand), uom: unitShort(line.baseUom, locale), count: line.usable.candidates.length + line.usable.more })}</p>
              {line.held.length > 0 && (
                <ul className="fw-pr-list">
                  {line.held.map((held, index) => (
                    <li key={index}>
                      <Tag tone="danger">{t(`reason.${held.reason}`)}</Tag> {t('materials.held', { lot: held.lotCode, quantity: q(held.onHand), uom: unitShort(line.baseUom, locale), count: held.hides })}
                    </li>
                  ))}
                </ul>
              )}
              {line.atWorkOrder.length > 0 ? (
                <SummaryTable
                  label={t('materials.atWorkOrder')}
                  columns={[t('materials.col.lotHide'), t('materials.col.held'), t('materials.col.cut'), t('materials.col.returnable')]}
                  align={[undefined, 'right', 'right', 'right']}
                  rows={line.atWorkOrder.map((held, index) => ({
                    id: String(index),
                    cells: [[held.lotCode, held.hideCode].filter(Boolean).join(' · ') || '—', `${q(held.quantity)} ${unitShort(line.baseUom, locale)}`, `${q(held.cut)} ${unitShort(line.baseUom, locale)}`, `${q(held.returnable)} ${unitShort(line.baseUom, locale)}`],
                  }))}
                />
              ) : (
                <p className="fw-pr-hint">{t('materials.nothingIssued')}</p>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
