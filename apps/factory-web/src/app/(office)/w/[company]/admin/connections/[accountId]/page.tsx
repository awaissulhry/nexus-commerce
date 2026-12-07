import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { ConnectionRecord } from '../../../../../../../areas/admin/connections/record/ConnectionRecord'

export const generateMetadata = officeTitle('titles:office.admin.connection')

/** Admin › Connections & API › a connection (SCR-087 Connection record; `?tab=overview|settings|calls|inbound`; the old `activity` opens Overview with the thread — B-TH-269). */
export default async function Page({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params
  return (
    <Suspense>
      <ConnectionRecord accountId={decodeURIComponent(accountId)} />
    </Suspense>
  )
}
