import { officeTitle } from '../../../../../../shell/office/page-title'
import { PeopleTabsOver } from '../../../../../../areas/people/everybody/PeoplePage'
import { PeopleByCustomerPage } from '../../../../../../areas/people/by-customer/PeopleByCustomerPage'

export const generateMetadata = officeTitle('shell:nav.people.byCustomer')

/**
 * People › People by customer (owb- order workflow, base settle 7; areas/people/nav.ts, permission roles.assign): which office people
 * work for which customer, and their extra rights (owb-of4). Still a DECLARED page until lead 88's nav flip (shell/nav/office-nav.ts:
 * DECLARED_PAGES → OFFICE_PAGES), so no menu row shows it before that.
 */
export default function PeopleByCustomerRoute() {
  return (
    <>
      <PeopleTabsOver on="byCustomer" />
      <PeopleByCustomerPage />
    </>
  )
}
