import { NowPage } from '../../../../../../areas/production/now/NowPage'
import { officeTitle } from '../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('shell:nav.production.now')

/** Production › Now: what waits, why, and who has it (areas/production/now), the first of the page's four tabs. */
export default function ProductionNowPage() {
  return <NowPage />
}
