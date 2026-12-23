'use client'

import { WithMessages } from '../../../record-panels/i18n'
import type { ApprovalRead } from '../home/api'
import { NS as HOME_NS } from '../home/model'
import { KindContent } from '../home/view/ApproveDialog'

/**
 * What one ask is about: the changed order line by line, with the amounts before and after for who sees prices. The part is the Home's own, so
 * it brings the Home's words with it: this window opens on an order's page and on the list of orders too, and there they are not loaded.
 */
export function AskFacts({ page }: { readonly page: ApprovalRead }) {
  return (
    <WithMessages namespaces={[HOME_NS, 'ds-words']}>
      <KindContent page={page} />
    </WithMessages>
  )
}
