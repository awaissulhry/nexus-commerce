import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { JobRecord } from '../../../../../../../areas/plant/jobs/record/JobRecord'

export const generateMetadata = officeTitle('titles:office.plant.maintenanceJob')

/** Plant › a maintenance job (SCR-149 record; `?tab=problem|handback`, B-TH-265: an old `photos` or `activity` opens Problem & photos). The company layout above loaded the shell. */
export default async function PlantJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <JobRecord jobId={id} />
    </Suspense>
  )
}
