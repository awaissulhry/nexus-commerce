import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { UsersPage } from '../../../../../../areas/admin/users/UsersPage'

export const generateMetadata = officeTitle('shell:nav.admin.users')

/** Admin › Users (SCR-010; areas/admin/nav.ts, users.view). `?audience=floor` opens the floor workers. */
export default function Page() {
  return (
    <Suspense>
      <UsersPage />
    </Suspense>
  )
}
