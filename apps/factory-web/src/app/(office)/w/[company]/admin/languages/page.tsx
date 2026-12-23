import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { LanguagesPage } from '../../../../../../areas/admin/languages/LanguagesPage'
import { completenessOf } from '../../../../../../areas/admin/languages/model'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'

export const generateMetadata = officeTitle('shell:nav.admin.languages')

/** How much of the app is written in each language: the words come with the build, so one count is enough. */
let written: ReturnType<typeof completenessOf> | null = null

/** Admin › Languages & formats (SCR-016; areas/admin/nav.ts, companies.view). */
export default function Page() {
  return (
    <Suspense>
      <LanguagesPage completeness={(written ??= completenessOf(CATALOGUE))} />
    </Suspense>
  )
}
