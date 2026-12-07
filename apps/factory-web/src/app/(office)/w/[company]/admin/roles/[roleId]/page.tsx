import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { RoleRecord } from '../../../../../../../areas/admin/roles/RoleRecord'

export const generateMetadata = officeTitle('titles:office.admin.role')

/** Admin › Roles & permissions › a role (SCR-012 Role record; `?tab=permissions|rules|users`; the old `activity` opens Permissions with the thread — B-TH-269). */
export default async function Page({ params }: { params: Promise<{ roleId: string }> }) {
  const { roleId } = await params
  return (
    <Suspense>
      <RoleRecord roleId={decodeURIComponent(roleId)} />
    </Suspense>
  )
}
