import { Suspense } from 'react'
import { LibraryClient } from './_library/LibraryClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › Library: "Where is the photo? What must I repair?" */
export default function ContentLibraryPage() {
  return <Suspense><LibraryClient /></Suspense>
}
