import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { Tasks } from '../../../../../../areas/home/tasks/Tasks'

export const generateMetadata = officeTitle('shell:nav.home.tasks')

/** Home › My tasks (SCR-233, B-W2a-40; `?scope=MINE|CREATED`, `?tile=`, `?q=`, `?open=<task id>`, `?new=1`). */
export default function Page() {
  return (
    <Suspense>
      <Tasks />
    </Suspense>
  )
}
