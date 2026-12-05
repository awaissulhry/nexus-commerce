'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Card, Field, KeyValue } from '@nexus/ui/components'
import { Button, Skeleton, Toggle } from '@nexus/ui/primitives'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { decimalText, moneyText } from '../../styles/model'
import type { CostingDefaults } from '../api'
import type { ProductSettingsActions, ProductSettingsModel } from '../view-model'
import { CardFailed } from './parts'
// owb-pd5b (S4, step 5.4): the factory's rates, the same ONE window as on the product's Cost tab.
import { RatesDoor } from '../../styles/cost/rates/RatesDoor'
// owr-s4-6 (C8): the company's switch "One person may keep a cost" moved here from the rates window (same write, same right).
import { keeperHeldOf, keeperShown, settingsInForce } from '../../styles/cost/rates/model'
import '../../styles/cost/now/cost.css'

/**
 * psettings.costing — Costing defaults (one home: Finance settings): the labour rates in force per department (cost per
 * minute and planned efficiency) and the overhead, read only, and the way to Finance settings. The cost per minute, (owr-b-82) the
 * planned efficiency and (owr-b-81) the overhead percent are the cost grain: "Not in your role" without money.cost (the server drops
 * them too). Without costing.view the card says where the values live and who reads them; nothing here is changed.
 * owb-pd5b step 5.4: "The factory's rates…" opens the same window as the product's Cost tab (costing.view and the cost grain, as that
 * tab; its fields change only with costing.rates.manage). owr-s4-6 (C8): the company's switch "One person may keep a cost" lives here
 * now, with its why and a reason for a change — shown only with costing.rates.manage (the write of PUT /costing/settings).
 */
export function CostingCard({ model, actions }: { model: ProductSettingsModel; actions?: ProductSettingsActions }) {
  const t = useT('products-settings')
  const locale = useLocale()
  const finance = model.can.finance ? (
    <Button size="sm" variant="secondary" asChild>
      <Link href={`${model.prefix}/finance/settings`}>
        {t('costing.open')} <ArrowUpRight size={13} aria-hidden />
      </Link>
    </Button>
  ) : null
  const rates = model.can.costing && model.can.cost ? <RatesDoor companyId={model.companyId} /> : null
  const link =
    finance || rates ? (
      <span className="fw-ct-doors">
        {rates}
        {finance}
      </span>
    ) : undefined
  const body = (): ReactNode => {
    if (!model.can.costing || !model.costing) return <p className="fw-pst-hint">{t('costing.noRight')}</p>
    if (model.costing.problem) return <CardFailed title={t('costing.failed')} problem={model.costing.problem} onRetry={actions?.onRetryCosting} />
    const value = model.costing.value
    if (!value) return <Skeleton height={140} />
    const rates = value.rates.filter((rate) => rate.inForce && rate.status === 'ACTIVE')
    // The overhead row in force (the company's own, else every company's; a company row that follows every company is not).
    const overhead = [value.settings.company, value.settings.tenant].find((row) => row !== null && row.id === value.settings.inForce) ?? null
    const items = [
      ...rates.map((rate) => ({
        label: t(`workCentre.${rate.workCentreKind}`),
        value: (
          <span className="fw-pst-cell">
            <span>{rate.costPerMinute === undefined || !model.can.cost ? t('costing.notInRole') : t('costing.perMinute', { amount: moneyText(rate.costPerMinute as string, rate.currency, locale) })}</span>
            {/* owr-b-82 (money wall): the planned efficiency is cost information — without money.cost the cell says "Not in your role" above, alone */}
            {rate.plannedEfficiencyPct === undefined || !model.can.cost ? null : <span className="fw-pst-sub">{t('costing.efficiency', { percent: decimalText(rate.plannedEfficiencyPct, locale) })}</span>}
          </span>
        ),
        hint: rate.companyId === null ? t('costing.everyCompany') : t('costing.thisCompany'),
      })),
      {
        label: t('costing.overhead'),
        // owr-b-81 (money wall): the overhead percent is cost information — "Not in your role" without money.cost, as the cost per minute.
        value: !overhead ? t('costing.noOverhead') : overhead.overheadPct === undefined || !model.can.cost ? t('costing.notInRole') : t('costing.overheadPct', { percent: decimalText(overhead.overheadPct, locale) }),
        hint: overhead ? (overhead.companyId === null ? t('costing.everyCompany') : t('costing.thisCompany')) : undefined,
      },
    ]
    return (
      <div className="fw-pst-stack">
        {rates.length === 0 && <p className="fw-pst-hint">{t('costing.noRates')}</p>}
        <KeyValue items={items} columns={2} dense labelCase="sentence" />
        {!model.can.cost && <p className="fw-pst-hint">{t('costing.noGrain')}</p>}
        {model.can.ratesManage && keeperShown(model.companyId) ? <KeeperSwitch saved={settingsInForce({ settings: value.settings }).oneKeeper} settings={value.settings} busy={model.busy === 'keeper'} actions={actions} /> : null}
      </div>
    )
  }
  return (
    <Card header={t('costing.title')} description={t('costing.description')} headerAction={link} headingLevel={2} className="fw-pst-card">
      <div className="fw-pst-stack">
        {body()}
        <p className="fw-pst-hint">{model.can.finance ? t('costing.where') : t('costing.whereNoRight')}</p>
      </div>
    </Card>
  )
}

/**
 * owr-s4-6 (C8) — "One person may keep a cost": the switch, what ON and OFF mean, and on a change the reason (logged) with Save. It
 * starts from the saved switch; Save waits with why (nothing changed, no reason, a write on its way).
 */
function KeeperSwitch({ saved, settings, busy, actions }: { saved: boolean; settings: CostingDefaults['settings']; busy: boolean; actions?: ProductSettingsActions }) {
  const t = useT('products-settings')
  const [on, setOn] = useState(saved)
  const [reason, setReason] = useState('')
  const [seen, setSeen] = useState(saved)
  // The saved switch moved (after a save, or another screen): the draft starts from it again.
  if (seen !== saved) {
    setSeen(saved)
    setOn(saved)
    setReason('')
  }
  const held = keeperHeldOf({ settings }, on, reason, busy)
  return (
    <section aria-labelledby="fw-pst-keeper" className="fw-ct-keeper fw-pst-stack">
      <label className="fw-ct-name">
        <Toggle size="sm" checked={on} onChange={setOn} />
        <span id="fw-pst-keeper">
          <b>{t('costing.keeper.title')}</b>
        </span>
      </label>
      <p className="fw-pst-hint">{t(on ? 'costing.keeper.on' : 'costing.keeper.off')}</p>
      {on !== saved && (
        <>
          <Field label={t('costing.keeper.reason')} required>
            <Textarea value={reason} rows={2} maxLength={200} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <span>
            <Button size="sm" variant="primary" heldReason={held ? t(held) : null} onClick={() => void actions?.onKeeper?.(on, reason.trim())}>
              {t('costing.keeper.save')}
            </Button>
          </span>
        </>
      )}
    </section>
  )
}
