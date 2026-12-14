import RoutingClient from './_routing/RoutingClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Warehouse routing (plan U16): which warehouse ships an order — the rules, their test and (ov2/routing-log)
 * the log. The screen lives in `./_routing/` with its pure model (`routingModel.ts`, tested).
 */
export default function RoutingPage() {
  return <RoutingClient />
}
