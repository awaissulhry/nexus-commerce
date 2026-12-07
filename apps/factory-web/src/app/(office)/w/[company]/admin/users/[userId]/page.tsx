import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { UserRecord } from '../../../../../../../areas/admin/users/record/UserRecord'

export const generateMetadata = officeTitle('titles:office.admin.user')

/** Admin › Users › an office person (SCR-011; `?tab=profile|roles|partner|sessions`; the old `activity` opens Profile with the thread — B-TH-269). */
export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  return (
    <Suspense>
      <UserRecord userId={decodeURIComponent(userId)} />
    </Suspense>
  )
}
