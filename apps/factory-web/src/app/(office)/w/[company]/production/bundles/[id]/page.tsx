import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { BundleRecord } from '../../../../../../../areas/production/bundles/record/BundleRecord'

export const generateMetadata = officeTitle('titles:office.production.bundle')

/** The Bundle record (SCR-259-record): `?tab=progress|scans|quality|ticket`. */
export default async function ProductionBundlePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <BundleRecord bundleId={id} />
    </Suspense>
  )
}
