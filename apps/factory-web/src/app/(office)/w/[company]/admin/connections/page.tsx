import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { ConnectionsPage } from '../../../../../../areas/admin/connections/ConnectionsPage'

export const generateMetadata = officeTitle('shell:nav.admin.connections')

/** Admin › Connections & API (SCR-087 with the mail domain, SCR-015; areas/admin/nav.ts, integrations.view). `#mail`. */
export default function Page() {
  return (
    <Suspense>
      <ConnectionsPage />
    </Suspense>
  )
}
