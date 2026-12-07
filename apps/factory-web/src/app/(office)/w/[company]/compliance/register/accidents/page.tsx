import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { AccidentLogPage } from '../../../../../../../areas/compliance/register/accidents/log/AccidentLogPage'

export const generateMetadata = officeTitle('titles:office.compliance.accidentLog')

/** Compliance › PPE register › the accident log (SCR-422, B-W2b-357; design compliance.register page.h "Accident log (W2b)"). */
export default function AccidentLogRoute() {
  return (
    <Suspense>
      <AccidentLogPage />
    </Suspense>
  )
}
