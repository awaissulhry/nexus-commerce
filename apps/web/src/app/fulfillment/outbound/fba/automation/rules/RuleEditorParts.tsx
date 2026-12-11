/**
 * Outbound › FBA automation › New rule — the parts (board F02FbaRuleEditor, fully held): the five steps shown for
 * reference, the footer (Cancel · Test on today's data · Save) and the test panel. Every control is a held DS Button
 * with the board's reason, never plain disabled. No state: exported for the markup test.
 */
import { FlaskConical, Play, Save } from 'lucide-react'

import { Card, EmptyState, KeyValue } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { LINKS } from '../fbaAutoModel'
import { RULE_COPY, RULE_HELD, type RuleStep } from './ruleEditorModel'
import s from '../automationPages.module.css'

export function RuleStepCard({ step, phone }: { step: RuleStep; phone?: boolean }) {
  return (
    <Card
      header={<span className={s.sectionHead}><span className={s.step} aria-hidden>{step.step}</span>{step.title}<Tag tone="neutral">Coming later</Tag></span>}
      description={step.text}
      headerAction={<Button size="sm" heldReason={step.held.reason}>{step.held.label}</Button>}
    >
      <KeyValue columns={3} phoneColumns={phone ? 2 : undefined} items={step.items} />
    </Card>
  )
}

/** Cancel (back to FBA automation) · Test on today's data · Save — the last two held. */
export function RuleFooter() {
  return (
    <div className={s.footer}>
      <Button asChild><Link href={LINKS.home}>{RULE_COPY.cancel}</Link></Button>
      <span className={s.grow} />
      <Button heldReason={RULE_HELD.test}><FlaskConical size={14} aria-hidden /> {RULE_COPY.test}</Button>
      <Button variant="primary" heldReason={RULE_HELD.save}><Save size={14} aria-hidden /> {RULE_COPY.save}</Button>
    </div>
  )
}

/** The test panel (board F02, right): Run the test held, and what it will show. */
export function RuleTestCard() {
  return (
    <Card header={RULE_COPY.testTitle} headerAction={<Button size="sm" heldReason={RULE_HELD.test}><Play size={13} aria-hidden /> {RULE_COPY.runTest}</Button>}>
      <EmptyState title="No rule to test" description={RULE_COPY.testEmpty} />
    </Card>
  )
}
