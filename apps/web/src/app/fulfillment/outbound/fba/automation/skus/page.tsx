import FbaSkusClient from './FbaSkusClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** FBA automation › SKU settings (plan U12 PR 2): every FBA SKU's numbers, live, and the calculator (`?calc=<sku>`). */
export default function FbaSkuSettingsPage() {
  return <FbaSkusClient />
}
