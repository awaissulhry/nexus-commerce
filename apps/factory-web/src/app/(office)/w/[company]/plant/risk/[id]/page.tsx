import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RiskRecord } from '../../../../../../../areas/plant/risk/record/RiskRecord'

export const generateMetadata = officeTitle('titles:office.plant.riskAssessment')

/** Plant › one risk assessment (SCR-209-record; `?tab=roles|plan|versions` and its dialogs). The company layout above loaded the shell. */
export default function RiskRecordRoute() {
  return (
    <Suspense>
      <RiskRecord />
    </Suspense>
  )
}
