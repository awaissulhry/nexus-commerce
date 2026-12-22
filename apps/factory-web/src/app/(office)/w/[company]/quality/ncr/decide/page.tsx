import { Suspense } from 'react'
import { ProblemsPage } from '../../../../../../../areas/quality/problems/ProblemsPage'
import { officeTitle } from '../../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('shell:nav.quality.problems')

/** Problems: what is wrong and one answer (areas/quality/problems). `?tab=hold|done|floor`, `?problem=<id>`, `?new=1`. */
export default function ProblemsRoute() {
  return (
    <Suspense>
      <ProblemsPage />
    </Suspense>
  )
}
