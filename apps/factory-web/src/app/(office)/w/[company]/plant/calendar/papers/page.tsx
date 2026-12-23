import { Suspense } from 'react'
import { PapersPage } from '../../../../../../../areas/plant/papers/PapersPage'
import { officeTitle } from '../../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('plant-repairs:papers.title')

/** Machines & safety › Safety papers (areas/plant/papers, safety.view or safety.health.view): one line for each paper the law asks. */
export default function PapersRoute() {
  return (
    <Suspense>
      <PapersPage />
    </Suspense>
  )
}
