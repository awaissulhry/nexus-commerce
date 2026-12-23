import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { JobsPage } from '../../../../../../areas/plant/jobs/JobsPage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.jobs')

/**
 * Plant › Maintenance › Maintenance jobs (SCR-149; areas/plant/nav.ts, permission plant.view): corrective, preventive,
 * inspection, improvement and safety work as a list or a board. The client container reads `?view=`, `?site=`,
 * `?machine=`, `?mode=board` and `?new=1`.
 */
export default function PlantJobsPage() {
  return (
    <Suspense>
      <MachineTabsOver on="repairs" />
      <JobsPage />
    </Suspense>
  )
}
