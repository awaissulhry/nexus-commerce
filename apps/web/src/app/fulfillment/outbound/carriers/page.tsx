import CarriersClient from './_carriers/CarriersClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Carriers (plan U15, board O31Carriers): who prints our labels. The screen lives in `./_carriers/` with its
 * pure model (`carrierWindowModel.ts`, tested). The old `/fulfillment/carriers` redirects here (`fulfillment/_area/moves.cjs`).
 */
export default function CarriersPage() {
  return <CarriersClient />
}
