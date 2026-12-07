import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { InspectionRecord } from '../../../../../../../areas/quality/inspections/record/InspectionRecord'

export const generateMetadata = officeTitle('titles:office.quality.inspection')

/** Quality › Inspections › an inspection (SCR-076; `?tab=result|checks|release`). */
export default async function InspectionRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <InspectionRecord inspectionId={decodeURIComponent(id)} />
    </Suspense>
  )
}
