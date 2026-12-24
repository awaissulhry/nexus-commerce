/** Full-screen builder route, one per type (/builder/<slug>). Criteria-based rule types use
 *  the shared RuleBuilder; a Budget Schedule uses ScheduleBuilder. An hourly plan has its own page
 *  (../../dayparting/new): the address it had here leads there and keeps what it asked for.
 *  A review automation (`review-automation?ruleId=`, Edit on Reviews › Settings › Automations) uses
 *  ReviewAutomationBuilder: not an ads rule type, so the "Select a Rule Type" chooser does not offer it. */
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'
import { ruleTypeBySlug } from '../../_shared/ruleTypes'
import { RuleBuilder } from '../../_shared/RuleBuilder'
import { ScheduleBuilder } from '../../_schedule/ScheduleBuilder'
import { planAddress } from '../../dayparting/_model/address'
import { ReviewAutomationBuilder } from '../../_review/ReviewAutomationBuilder'
import { REVIEW_AUTOMATION_SLUG } from '../../_review/reviewAutomationForm'

export const dynamic = 'force-dynamic'

export default async function Page({ params, searchParams }: { params: Promise<{ type: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { type } = await params
  if (type === REVIEW_AUTOMATION_SLUG) return <ReviewAutomationBuilder />
  const rt = ruleTypeBySlug(type)
  if (!rt) notFound()
  if (rt.slug === 'dayparting-schedule') redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), planAddress(await searchParams)))
  if (rt.slug === 'budget-schedule') return <ScheduleBuilder slug={rt.slug} />
  return <RuleBuilder slug={rt.slug} />
}
