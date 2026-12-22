'use client'

import { PartyRecord } from '../../../parties/_shared/PartyRecord'
import { PortalAccess } from '../../../sales/customers/portal/PortalAccess'
import type { PortalPart } from '../../../sales/customers/portal/view/PortalAccessView'
import { LoginsCard } from '../../../sales/customers/logins/Logins'
import { ApprovedSources } from '../sources/ApprovedSources'
// B-W2b-172: the supplier questionnaire (B-TH-260: on Documents & questionnaire, `?tab=documents`).
import { Questionnaire } from '../questionnaire/Questionnaire'
// B-W2b-334: the supplier in depth (kinds, status, origin, closures, what each contact receives, Documents & qualification,
// Quality & rating, Bank details).
import { SupplierDepthProvider, supplierDepthSlot } from '../depth/SupplierDepth'

/** The rest of Portal access: its people are the logins' card. */
const BESIDE_LOGINS: readonly PortalPart[] = ['settings', 'preview', 'limits', 'requests']

/**
 * `/w/<company>/purchasing/suppliers/<id>` (SCR-057): the shared party record (areas/parties/_shared) on the buying side,
 * with Purchasing's own Items & prices tab (`?tab=items`: the supplier's approved sources, B-W2a-69) in its slot, and its
 * W2b parts (B-W2b-334, `?tab=documents|quality|bank` and the Overview's and Contacts' cards) in the depth slot.
 */
export function SupplierRecord({ partyId }: { partyId: string }) {
  return (
    <SupplierDepthProvider partyId={partyId}>
      <PartyRecord
        side="suppliers"
        partyId={partyId}
        items={(party) => <ApprovedSources party={party} />}
        // B-W2b-180: Portal access (`?tab=portal`; the same tab as a customer's, areas/sales/customers/portal).
        // Who can sign in stands first, with the same rows and windows as a customer's: Purchasing gives, renews and stops a login here.
        portal={(party) => (
          <>
            <LoginsCard partyId={party.id} invites />
            <PortalAccess side="suppliers" party={{ id: party.id, name: party.tradeName ?? party.legalName, companyId: party.companyId }} parts={BESIDE_LOGINS} />
          </>
        )}
        // B-W2b-172: the supplier questionnaire (B-TH-260: on Documents & questionnaire, areas/purchasing/suppliers/questionnaire).
        questionnaire={(party) => <Questionnaire partyId={party.id} />}
        depth={supplierDepthSlot}
      />
    </SupplierDepthProvider>
  )
}
