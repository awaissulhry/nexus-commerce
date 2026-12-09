import type { Metadata } from 'next'
import { RuleEditorClient } from '../rule/RuleEditorClient'

export const metadata: Metadata = { title: 'Products · Bulk operations · Automation · Rule' }
export const dynamic = 'force-dynamic'

/** Bulk operations › Automation › one rule (AUTO-2): `new` makes a rule. */
export default async function BulkAutomationRulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <RuleEditorClient id={decodeURIComponent(id)} />
}
