import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { FinanceSettingsPage } from '../../../../../../areas/finance/settings/FinanceSettingsPage'

export const generateMetadata = officeTitle('shell:nav.finance.settings')

/** Finance › Finance settings (SCR-083; permission invoices.view): what every invoice takes, per company. */
export default function FinanceSettingsRoute() {
  return (
    <Suspense>
      <FinanceSettingsPage />
    </Suspense>
  )
}
