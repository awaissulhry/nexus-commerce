import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { OneCardOfAddress } from '../../../../../../lib/one-card/OneCardOfAddress'
import { FloorRulesPage } from '../../../../../../areas/production/settings/FloorRulesPage'

export const generateMetadata = officeTitle('shell:nav.production.floorRules')

/**
 * Production › Settings › Floor rules & codes (SCR-074; areas/production/nav.ts, permission production.settings.view):
 * per site, who floor records name (the monitoring switch with its legal basis), the floor checks and bundle codes, the
 * standard bundle size, the floor's reason codes, off-standard codes and help-call routing. `?site=`,
 * `?tab=rules|codes|offstd|calls`; `?card=names`: only who floor records name ("Get the factory ready").
 */
export default function ProductionSettingsPage() {
  return (
    <Suspense>
      <OneCardOfAddress cards={['names']}>
        <FloorRulesPage />
      </OneCardOfAddress>
    </Suspense>
  )
}
