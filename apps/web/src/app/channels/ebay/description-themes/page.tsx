'use client'

import { useSearchParams } from 'next/navigation'
import { useRouter } from '@/lib/workspaces/navigation'
import { PageHeader } from '@/design-system/patterns'
import { EbayDescriptionStudio } from '@/app/products/ebay-flat-file/DescriptionStudio'

export default function DescriptionThemesPage() {
  const router = useRouter()
  const search = useSearchParams()
  return <>
    <PageHeader title="Description themes" subtitle="A theme puts the photos, the details and your policies around the text of a listing." />
    <div style={{ height: 'calc(100dvh - 290px)', minHeight: 520 }}>
      <EbayDescriptionStudio open embedded marketplace={search.get('market') ?? 'IT'}
        sampleProductId={search.get('product') ?? undefined} onClose={() => router.push('/products')} />
    </div>
  </>
}
