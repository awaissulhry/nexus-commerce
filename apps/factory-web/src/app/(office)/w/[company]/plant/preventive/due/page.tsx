import { Suspense } from 'react'
import { ChecksPage } from '../../../../../../../areas/plant/checks/ChecksPage'
import { officeTitle } from '../../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('plant-repairs:checks.title')

/** Machines & safety › Checks due (areas/plant/checks, permission plant.view): the next checks of the machines, "Done…" on the row. */
export default function ChecksRoute() {
  return (
    <Suspense>
      <ChecksPage />
    </Suspense>
  )
}
