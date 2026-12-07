import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { ImportPage } from '../../../../../../areas/admin/import/ImportPage'

export const generateMetadata = officeTitle('shell:nav.admin.import')

/** Admin › Import & export (SCR-017; areas/admin/nav.ts, imports.view). `?importer=<key>`, `?new=1`, `?job=<id>`. */
export default function Page() {
  return (
    <Suspense>
      <ImportPage />
    </Suspense>
  )
}
