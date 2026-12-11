import AnalyticsClient from './_analytics/AnalyticsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Analytics (plan U13; board O29Analytics): how fast we ship, how often we are late and what labels cost, over
 * 7, 30 or 90 days. The screen lives in `./_analytics/` with its pure model (`analyticsModel.ts`, tested).
 */
export default function AnalyticsPage() {
  return <AnalyticsClient />
}
