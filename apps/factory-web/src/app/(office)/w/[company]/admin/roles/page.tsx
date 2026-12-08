import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { RolesPage } from '../../../../../../areas/admin/roles/RolesPage'

export const generateMetadata = officeTitle('shell:nav.admin.roles')

/** Admin › Roles & permissions (SCR-012; areas/admin/nav.ts, roles.view). */
export default function Page() {
  return (
    <Suspense>
      <RolesPage />
    </Suspense>
  )
}
