import { Suspense } from 'react'
import { MissingPage } from '../../../../../../../areas/compliance/missing/MissingPage'
import { officeTitle } from '../../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('compliance-missing:title')

/** Certificates & papers › Missing (areas/compliance/missing, compliance.certificates.view): what the goods of the orders still need. */
export default function MissingRoute() {
  return (
    <Suspense>
      <MissingPage />
    </Suspense>
  )
}
