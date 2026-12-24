import { redirect } from 'next/navigation'

/** The old page of one order: the order window over the list does its work. Old links and bookmarks keep working (also `ordersMoves.cjs`). */
export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, { tab }] = [await params, await searchParams]
  redirect(`/orders/all?order=${encodeURIComponent(id)}${tab ? `&section=${encodeURIComponent(tab)}` : ''}`)
}
