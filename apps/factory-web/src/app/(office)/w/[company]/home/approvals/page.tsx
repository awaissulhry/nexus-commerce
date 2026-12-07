import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { Approvals } from '../../../../../../areas/home/approvals/Approvals'

export const generateMetadata = officeTitle('shell:nav.home.approvals')

/** Home › Approvals (SCR-030; W1: quote approvals; `?view=waiting|mine|decided`, `?open=<request id>`). */
export default function Page() {
  return (
    <Suspense>
      <Approvals />
    </Suspense>
  )
}
