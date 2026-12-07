import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { DocumentsPage } from '../../../../../../areas/admin/documents/DocumentsPage'

export const generateMetadata = officeTitle('shell:nav.admin.documents')

/**
 * Admin › Documents & numbering (SCR-014; areas/admin/nav.ts, numbering.view): the number series with the Fiscal check,
 * the document templates and the e-mail templates (B-W2b-432). `?view=documents|mail`, `?company=<id>`, `?series=<id>`,
 * `?numbers=<id>`, `?new=series`.
 */
export default function Page() {
  return (
    <Suspense>
      <DocumentsPage />
    </Suspense>
  )
}
