/** Suspense: the page reads its address (`useSearchParams`), which waits during prerender. */
import { Suspense } from 'react'
import { ProductPage } from '../_one/ProductPage'

export const dynamic = 'force-dynamic'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense fallback={null}>
      <ProductPage key={id} id={decodeURIComponent(id)} />
    </Suspense>
  )
}
