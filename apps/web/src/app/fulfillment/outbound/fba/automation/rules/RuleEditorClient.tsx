'use client'

/**
 * Outbound › FBA automation › New rule (`…/fba/automation/rules/new`, plan U12 PR 3; board F02FbaRuleEditor). Fully
 * held: FBA rules have no service yet. The page shows the editor's five steps for reference, with the FBA settings a new
 * rule would start from (one GET: /api/fulfillment/replenishment/fba), and holds every control with the board's reason.
 * Nothing is written.
 */
import { ChevronLeft } from 'lucide-react'

import { Banner, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { OutboundFrame } from '../../../_shell/OutboundShell'
import { useGet } from '../useGet'
import { AutoTodayBanner } from '../AutoTodayBanner'
import { LINKS, READS, readFailure, readSkuAnswer, type SkuRead } from '../fbaAutoModel'
import { RuleFooter, RuleStepCard, RuleTestCard } from './RuleEditorParts'
import { RULE_COPY, ruleSteps } from './ruleEditorModel'
import s from '../automationPages.module.css'

export default function RuleEditorClient() {
  const skus = useGet<SkuRead>(READS.skus(null), readSkuAnswer)
  const phone = useNarrow()
  const answer = skus.data?.ok ? skus.data.answer : null
  const failed = skus.error ? readFailure('skus', skus.status, skus.error, !!skus.data) : null

  return (
    <OutboundFrame
      kind="page"
      title={RULE_COPY.title}
      subtitle={RULE_COPY.subtitle}
      actions={<Button size="sm" asChild><Link href={LINKS.home}><ChevronLeft size={13} aria-hidden /> {RULE_COPY.back}</Link></Button>}
    >
      <div className={s.page}>
        <AutoTodayBanner title={RULE_COPY.todayTitle}>{RULE_COPY.todayText}</AutoTodayBanner>
        {failed && (
          <Banner tone="warning" title={failed.title} action={failed.retry ? <Button size="sm" onClick={skus.reload}>Try again</Button> : undefined}>{failed.text}</Banner>
        )}
        <div className={s.split}>
          <div className={s.stack}>
            {ruleSteps(answer).map((step) => <RuleStepCard key={step.id} step={step} phone={phone} />)}
            <RuleFooter />
          </div>
          <div className={s.stack}>
            <RuleTestCard />
          </div>
        </div>
      </div>
    </OutboundFrame>
  )
}
