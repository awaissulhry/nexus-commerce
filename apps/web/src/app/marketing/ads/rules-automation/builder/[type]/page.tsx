/** The old address of every builder (/builder/<slug>). The seven kinds of rule have the rule maker, a page for each kind
 *  (`_maker/`): their old links go on to it, a stored rule and a market with them. Schedule types (Budget Schedule ·
 *  Dayparting) still use ScheduleBuilder here.
 *  A review automation (`review-automation?ruleId=`, Edit on Reviews › Settings › Automations) uses
 *  ReviewAutomationBuilder: not an ads rule type, so the "Select a Rule Type" chooser does not offer it. */
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'
import { MAKER_PATH, makerHref, type RuleKind } from '../../_maker/kinds'
import { ruleTypeBySlug } from '../../_shared/ruleTypes'
import { ScheduleBuilder } from '../../_schedule/ScheduleBuilder'
import { RankGoalBuilder } from '../../_rank/RankGoalBuilder'
import { ReviewAutomationBuilder } from '../../_review/ReviewAutomationBuilder'
import { REVIEW_AUTOMATION_SLUG } from '../../_review/reviewAutomationForm'

export const dynamic = 'force-dynamic'

export default async function Page({ params, searchParams }: { params: Promise<{ type: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { type } = await params
  if (type === REVIEW_AUTOMATION_SLUG) return <ReviewAutomationBuilder />
  const rt = ruleTypeBySlug(type)
  if (!rt) notFound()
  // RGD.0 — Dayparting Schedule now defaults to the rank-goal builder (which itself toggles to the
  // classic ScheduleBuilder via ?style=classic). Budget Schedule keeps the dedicated ScheduleBuilder.
  if (rt.slug === 'dayparting-schedule') return <RankGoalBuilder />
  if (rt.slug === 'budget-schedule') return <ScheduleBuilder slug={rt.slug} />
  if (!(rt.slug in MAKER_PATH)) notFound()
  const q = await searchParams, one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), makerHref(rt.slug as RuleKind, { ruleId: one(q.ruleId), market: one(q.market) })))
}
