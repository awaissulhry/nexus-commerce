import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { JobSheet } from '../../../../../../../../areas/plant/jobs/sheet/JobSheet'

export const generateMetadata = officeTitle('titles:office.plant.jobSheet')

/** Plant › a maintenance job › its job sheet (a new tab, printed for the technician with a QR that opens the job). */
export default async function PlantJobSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <JobSheet jobId={id} />
    </Suspense>
  )
}
