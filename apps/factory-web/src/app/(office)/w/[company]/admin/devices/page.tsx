import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { DevicesPage } from '../../../../../../areas/admin/devices/DevicesPage'

export const generateMetadata = officeTitle('shell:nav.admin.devices')

/** Admin › Devices & printers (SCR-013; areas/admin/nav.ts, devices.view). `?mode=printers`, `?enrol=1`. */
export default function Page() {
  return (
    <Suspense>
      <DevicesPage />
    </Suspense>
  )
}
