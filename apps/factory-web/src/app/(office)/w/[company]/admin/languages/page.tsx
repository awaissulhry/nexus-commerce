import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { LanguagesPage } from '../../../../../../areas/admin/languages/LanguagesPage'

export const generateMetadata = officeTitle('shell:nav.admin.languages')

/** Admin › Languages & formats (SCR-016; areas/admin/nav.ts, companies.view). */
export default function Page() {
  return (
    <Suspense>
      <LanguagesPage />
    </Suspense>
  )
}
