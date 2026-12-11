import RulesScreen from './_rules/RulesScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Shipping rules (plan U14): the rules that pick the carrier and service when a shipment is created, first
 * match wins. The screen lives in `./_rules/` with its pure model (`rulesModel.ts`, tested).
 */
export default function ShippingRulesPage() {
  return <RulesScreen />
}
