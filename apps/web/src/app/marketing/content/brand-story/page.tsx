import { Suspense } from 'react'
import { AplusClient } from '../_aplus/AplusClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › Brand Story: the same list and the same editor as A+ content. */
export default function ContentBrandStoryPage() {
  return <Suspense><AplusClient kind="story" /></Suspense>
}
