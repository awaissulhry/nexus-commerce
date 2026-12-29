import { Suspense } from 'react'
import { BrandKitClient } from '../_brand/BrandKitClient'
import { MayOpen } from '../_parts/MayOpen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › Brand kit: "How does the brand look and speak? Does our content follow it?" */
export default function ContentBrandKitPage() {
  return <Suspense><MayOpen right="brand.manage" title="Brand kit" thing="the brand kit"><BrandKitClient /></MayOpen></Suspense>
}
