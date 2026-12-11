import McfClient from './_mcf/McfClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › MCF orders (plan U10): orders from other channels that Amazon ships from FBA stock, with Sync and Cancel at
 * Amazon. The screen lives in `./_mcf/` with its pure model (`mcfModel.ts`, tested). Replaces the old Stock › MCF page.
 */
export default function McfPage() {
  return <McfClient />
}
