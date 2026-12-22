import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ChemicalsPage } from '../../../../../../areas/plant/chemicals/ChemicalsPage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.chemicals')

/**
 * Plant › Health & safety › Chemicals & waste (SCR-213; areas/plant/nav.ts, permission safety.view): the chemical register,
 * the safety data sheet library and the cabinet QR. The client container reads `?tile=`, `?status=`, `?use=`, `?cabinet=`,
 * `?q=`, `?open=`, `?do=`, `?sheet=`, `?new=`, `?qr=`.
 */
export default function ChemicalsRoute() {
  return (
    <Suspense>
      <MachineTabsOver on="papers" />
      <ChemicalsPage />
    </Suspense>
  )
}
