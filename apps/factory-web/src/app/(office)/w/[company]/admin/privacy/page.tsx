import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { OneCardOfAddress } from '../../../../../../lib/one-card/OneCardOfAddress'
import { PrivacyPage } from '../../../../../../areas/admin/privacy/PrivacyPage'

export const generateMetadata = officeTitle('shell:nav.admin.privacy')

/**
 * Admin › Data › Privacy & notices (SCR-086; areas/admin/nav.ts, privacy.view): the privacy duties with the floor's gate
 * per site, the worker / staff / public notices and who acknowledged them, the DPIA and the record of processing
 * activities. `?company=<id>`, `?view=notices|dpia|register`, `?open=<noticeId>`; `?card=paper`: only the paper on work data ("Get the
 * factory ready").
 */
export default function Page() {
  return (
    <Suspense>
      <OneCardOfAddress cards={['paper']}>
        <PrivacyPage />
      </OneCardOfAddress>
    </Suspense>
  )
}
