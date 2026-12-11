'use client'

/**
 * Outbound › FBA automation › FBA settings (`…/fba/automation/settings`, plan U12 PR 3; board F07FbaSettings). Today
 * half only: the numbers the server uses now, read-only; every write held "Coming later".
 *
 *   header   Back to FBA automation
 *   body     Today banner · a read that failed · sections 1 Business level (held) · 2 Days and cover (live) ·
 *            3 Warehouses that may feed FBA (From, pool, Restock report live; switches held) · 4 Runs and limits (held) ·
 *            footer No changes · Reset · Save (held) · Owner switches (words)
 *
 * Reads, both GET: /api/fulfillment/replenishment/fba (settings, From, pool) and …/fba-restock/status. Nothing writes.
 */
import { ChevronLeft } from 'lucide-react'

import { Banner, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { OutboundFrame } from '../../../_shell/OutboundShell'
import { useGet } from '../useGet'
import { AutoTodayBanner } from '../AutoTodayBanner'
import { LINKS, READS, readFailure, readRestockStatus, readSkuAnswer, type RestockStatus, type SkuRead } from '../fbaAutoModel'
import { OwnerSwitches, SettingsFooter, SettingsSectionCard } from './SettingsParts'
import { SETTINGS_COPY, settingsRefusal, settingsSections } from './settingsModel'
import s from '../automationPages.module.css'

export default function SettingsClient() {
  const skus = useGet<SkuRead>(READS.skus(null), readSkuAnswer)
  const restock = useGet<RestockStatus>(READS.restock(), readRestockStatus)
  const phone = useNarrow()

  const answer = skus.data?.ok ? skus.data.answer : null
  const refusal = skus.data && !skus.data.ok ? settingsRefusal(skus.data.refusal, skus.data.message) : null
  const sections = settingsSections({ answer, restock: restock.data ?? null })
  const failures = ([['skus', skus], ['restock', restock]] as const).flatMap(([name, read]) =>
    read.error ? [{ name, reload: read.reload, ...readFailure(name, read.status, read.error, !!read.data) }] : [])

  return (
    <OutboundFrame
      kind="page"
      title={SETTINGS_COPY.title}
      subtitle={SETTINGS_COPY.subtitle}
      actions={<Button size="sm" asChild><Link href={LINKS.home}><ChevronLeft size={13} aria-hidden /> {SETTINGS_COPY.back}</Link></Button>}
    >
      <div className={s.page}>
        <AutoTodayBanner title={SETTINGS_COPY.todayTitle}>{SETTINGS_COPY.todayText}</AutoTodayBanner>
        {refusal && (
          <Banner tone="warning" title={refusal.title} action={refusal.retry ? <Button size="sm" onClick={skus.reload}>Try again</Button> : undefined}>
            {refusal.text}
          </Banner>
        )}
        {failures.map((f) => (
          <Banner key={f.name} tone="warning" title={f.title} action={f.retry ? <Button size="sm" onClick={f.reload}>Try again</Button> : undefined}>{f.text}</Banner>
        ))}
        <div className={s.split}>
          <div className={s.stack}>
            {sections.map((section) => <SettingsSectionCard key={section.id} section={section} phone={phone} />)}
            <SettingsFooter />
          </div>
          <div className={s.stack}>
            <OwnerSwitches />
          </div>
        </div>
      </div>
    </OutboundFrame>
  )
}
