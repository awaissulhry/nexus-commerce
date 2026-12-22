import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ProblemTabsOver } from '../../../../../../areas/quality/_tabs/ProblemTabs'
import { ScrapPage } from '../../../../../../areas/production/scrap/ScrapPage'

export const generateMetadata = officeTitle('shell:nav.production.scrap')

/**
 * Production › Floor control › Scrap & rework (SCR-140; areas/production/nav.ts, permission production.scrap.view): the
 * tiles, the pareto by reason, operation or style, and every scrap and rework row (`?view=`, `?period=`, `?kind=`,
 * `?by=`, `?group=`, `?q=`, `?open=<row>`, `?replace=<row>`). The company layout above loaded the session and the shell.
 */
export default function ProductionScrapPage() {
  return (
    <Suspense>
      <ProblemTabsOver on="work" />
      <ScrapPage />
    </Suspense>
  )
}
