import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { AuditPage } from '../../../../../../areas/admin/audit/AuditPage'

export const generateMetadata = officeTitle('shell:nav.admin.audit')

/**
 * Admin › Audit log (SCR-018; areas/admin/nav.ts, audit.read). The address holds the filters and the open entry:
 * `?view=&who=&surface=&type=&record=&area=&company=&period=&mode=table&open=<id>`.
 */
export default function Page() {
  return (
    <Suspense>
      <AuditPage />
    </Suspense>
  )
}
