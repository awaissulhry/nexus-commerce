'use client'

import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { PortalShellView, type PortalShellViewModel } from '../../../shell/view/PortalShellView'
import { NS } from '../model'
import { CustomerHomeView, type CustomerHomeViewModel } from './CustomerHomeView'

/**
 * SCR-183 as one case of the design review (owb-po-lm1): the portal frame (PortalShellView, its band filled as the live page fills
 * it: "Good morning, <first name>") around the customer's Home, with made-up data. The live page (CustomerHome) builds the same view
 * model from its two reads (the orders sheet and the frame's task list).
 */

export interface HomeCaseModel {
  shell: PortalShellViewModel
  home: CustomerHomeViewModel
}

/** A case is drawn in the page's language: its made-up words come in both. */
export type HomeCaseBuilder = (locale: Locale) => HomeCaseModel

export function HomeCase({ model: build }: { model: HomeCaseBuilder }) {
  const model = build(useLocale())
  return (
    <WithMessages namespaces={[NS, 'portal', 'shell', 'ds-words']}>
      <PortalShellView model={model.shell}>
        <CustomerHomeView model={model.home} />
      </PortalShellView>
    </WithMessages>
  )
}
