import TrackingClient from './_tracking/TrackingClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Tracking to channels (plan U8): the tracking numbers sent back to Amazon, eBay, Shopify and Etsy, the ones
 * that failed and the ones never sent. The screen lives in `./_tracking/` with its pure model (`trackingModel.ts`, tested).
 */
export default function TrackingPage() {
  return <TrackingClient />
}
