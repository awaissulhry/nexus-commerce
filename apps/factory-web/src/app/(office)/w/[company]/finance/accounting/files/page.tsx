import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ExportFiles } from '../../../../../../../areas/finance/accounting/files/ExportFiles'

export const generateMetadata = officeTitle('titles:office.finance.exportFiles')

/** Finance › Close › Accounting export › Export files (opened in a new tab: `?export=<id>`, several `?exports=a,b`). */
export default function AccountingExportFilesPage() {
  return (
    <Suspense>
      <ExportFiles />
    </Suspense>
  )
}
