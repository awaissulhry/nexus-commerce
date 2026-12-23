import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { RulesListPage } from '../../../../../../areas/admin/rules/RulesListPage'

export const generateMetadata = officeTitle('shell:nav.admin.rules')

/** Admin › Settings › Rules: every rule of the factory as a question, its answer now and the usual one (areas/admin/rules). */
export default function Page() {
  return (
    <Suspense>
      <RulesListPage />
    </Suspense>
  )
}
