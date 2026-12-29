import { ImpactReview } from '../../_shared/ImpactReview'
import styles from '../../_shared/impactReview.module.css'
import { PageHeader } from '@/design-system/patterns'

export default async function MappingImpactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <div className={styles.page}>
    <PageHeader title="What the rule would change" />
    <ImpactReview jobId={id} alone />
  </div>
}
