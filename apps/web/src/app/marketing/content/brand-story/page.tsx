import { Suspense } from 'react'
import { AplusClient } from '../_aplus/AplusClient'
import { MayOpen } from '../_parts/MayOpen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › Brand Story: the same list and the same editor as A+ content. */
export default function ContentBrandStoryPage() {
  return <Suspense><MayOpen right="brand.manage" title="Brand Story" thing="the Brand Stories"><AplusClient kind="story" /></MayOpen></Suspense>
}
