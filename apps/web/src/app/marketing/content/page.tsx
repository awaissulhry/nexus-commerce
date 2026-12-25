import { Suspense } from 'react'
import { LibraryClient } from './_library/LibraryClient'
import { MayOpen } from './_parts/MayOpen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › Library: "Where is the photo? What must I repair?" */
export default function ContentLibraryPage() {
  return <Suspense><MayOpen right="assets.manage" title="Library" thing="the library"><LibraryClient /></MayOpen></Suspense>
}
