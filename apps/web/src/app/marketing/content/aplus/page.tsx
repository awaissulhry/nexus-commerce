import { Suspense } from 'react'
import { AplusClient } from '../_aplus/AplusClient'
import { MayOpen } from '../_parts/MayOpen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › A+ content: "What did Amazon refuse? Where is a country missing?" */
export default function ContentAplusPage() {
  return <Suspense><MayOpen right="aplus.manage" title="A+ content" thing="the A+ content"><AplusClient kind="aplus" /></MayOpen></Suspense>
}
