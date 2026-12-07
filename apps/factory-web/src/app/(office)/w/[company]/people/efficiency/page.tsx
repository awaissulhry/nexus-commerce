import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { EfficiencyPage } from '../../../../../../areas/people/efficiency/EfficiencyPage'

export const generateMetadata = officeTitle('shell:nav.people.efficiency')

/**
 * People › Efficiency (SCR-161; areas/people/nav.ts, permission people.efficiency.view): lines and operations, never a person. The
 * client container reads `?from=`, `?to=`, `?line=`, `?style=`, `?compare=1`, `?day=`, `?open=`.
 */
export default function PeopleEfficiencyPage() {
  return (
    <Suspense>
      <EfficiencyPage />
    </Suspense>
  )
}
