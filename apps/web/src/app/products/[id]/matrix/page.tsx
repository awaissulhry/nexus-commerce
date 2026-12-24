/**
 * The old size matrix (colour × size with price and stock). The product studio's Matrix does all of it, for every channel,
 * with Undo and with the price rules; this page saved an emptied price as 0 and "139,90" as 13990. Old links land there.
 */
import { redirect } from 'next/navigation'

export default async function ProductMatrixPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/products/${encodeURIComponent(id)}/edit/studio?tab=matrix`)
}
