import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RoleSheetsPrint } from '../../../../../../../areas/plant/risk/role-sheets/RoleSheetsPrint'

export const generateMetadata = officeTitle('titles:office.plant.roleSheets')

/** Plant › Risk assessment › Role sheet (print) (a new tab): `?id=<sheet>&id=…`. */
export default function RoleSheetsRoute() {
  return (
    <Suspense>
      <RoleSheetsPrint />
    </Suspense>
  )
}
