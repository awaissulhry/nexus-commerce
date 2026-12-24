import { Suspense } from 'react'
import { AplusClient } from '../_aplus/AplusClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Content › A+ content: "What did Amazon refuse? Where is a country missing?" */
export default function ContentAplusPage() {
  return <Suspense><AplusClient kind="aplus" /></Suspense>
}
