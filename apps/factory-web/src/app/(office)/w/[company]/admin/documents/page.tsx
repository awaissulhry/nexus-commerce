import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { DocumentsPage } from '../../../../../../areas/admin/documents/DocumentsPage'

export const generateMetadata = officeTitle('shell:nav.admin.documents')

/**
 * Admin › Documents & numbering (SCR-014; areas/admin/nav.ts, numbering.view): how the papers look, the number series with the
 * Fiscal check, the mails (B-W2b-432) and the papers that must be there. `?view=numbers|mail|required`, `?company=<id>`, `?series=<id>`,
 * `?numbers=<id>`, `?new=series`.
 */
export default function Page() {
  return (
    <Suspense>
      <DocumentsPage />
    </Suspense>
  )
}
