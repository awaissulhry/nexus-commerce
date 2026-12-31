'use client'

import type { ReactNode } from 'react'
import { Banner, Disclosure } from '@nexus/ui/components'
import { useT } from '../../../../../../lib/i18n/provider'
import { facesOf, sectionFacesOf } from '../../people/faces'
import { PEOPLE_MORE_ID, PeopleFaces, PeopleLine } from './PeopleFaces'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { PortalAccessMessages, PortalStepUp } from '../../../portal/view/parts'
import { PortalDialogs } from '../../../portal/view/PortalDialogs'
import type { PortalAccessActions, PortalAccessModel } from '../../../portal/model'
import type { PeopleChip } from '../../people/answer'
import { PEOPLE_TAB_NAMESPACES } from '../../people/model'
import type { PeopleMtm, PeopleTabActions, PeopleTabModel } from '../../people/tab'
import { LinkDialog } from '../../../../mtm/view/LinkDialog' // F-CA-209: Made-to-measure's own windows, in place
import { MeasurementsDialog } from '../../../../mtm/view/MeasurementsDialog' // F-CA-209
import { RidersSection } from './RidersSection' // F-CA-209
import { AddRiderDialog } from './AddRiderDialog' // F-CA-215: the NEW windows of Riders
import { ChangeTeamDialog } from './ChangeTeamDialog' // F-CA-215
import { PrivacySection } from './PrivacySection' // F-CA-225
import { ArchiveDialog } from './ArchiveDialogs' // F-CA-225
import { PrivacyWindows, type PrivacyActions, type PrivacyModel } from '../../../depth/view/PrivacyCard' // F-CA-225: the depth provider's own windows
import { AddressesSection } from './AddressesSection'
import { PeopleAnswer } from './PeopleAnswer'
import { PeopleSection } from './PeopleSection'
import { RefuseAddressDialog } from './RefuseAddressDialog'
import './people.css'
import { scrollWay } from '../../../../../../lib/less-motion/scroll-way'

/**
 * F-CA-113 (customer page › PEOPLE & ADDRESSES tab, lane ca-; 10-design §1, §2, §8; 18-lead-settles Z2, Z13) — the tab's LAYOUT, and
 * only that. Its root is the Production kit's size container and ours (`fw-pt fw-ca`: every list chooses its columns by the ROOM it
 * has, never the screen, so the thread dock re-lays it at once). The answer line on top, then the sections STACK at every room: People
 * (#people) · Addresses (#addresses) · Riders & measurements (#riders) · Personal data (#personal-data). Made-to-measure's New
 * measurements and Send a link, the personal-data windows (from each person's ⋯) and the Archive windows open here. The windows open here in place:
 * the portal's own (PortalDialogs and its fresh code), and the NEW Refuse… window; the contact and address windows are the record's
 * (PartyDialogs, mounted by the record). Draws its model; reads nothing.
 */

export interface PeopleTabProps {
  /** null: the party is still read (the answer line reads). */
  readonly model: PeopleTabModel | null
  readonly actions?: PeopleTabActions | undefined
  /** The portal container's model and acts (its windows mount here); null: no portal right. */
  readonly portal?: { readonly model: PortalAccessModel; readonly actions?: PortalAccessActions | undefined } | null | undefined
  /** The customer's own page (Portal settings ›). */
  readonly recordHref: string
  /** F-CA-225 (W2.4; Z14): the personal-data windows (the depth provider's own), opened from each person's ⋯; null: none mounted. */
  readonly privacy?: { readonly model: PrivacyModel; readonly actions?: PrivacyActions | undefined } | null | undefined
  /** F-CA-209: Made-to-measure's windows (New measurements, Send a measurement link); null: none mounted. */
  readonly mtm?: PeopleMtm | null | undefined
  /** Who of the customer can sign in, and the acts on each login (the container's card; null: this reader sees no logins). */
  readonly logins?: ReactNode
  /** owb-of7 step 3: the card "Factory people" (the container's; null: not read, or the read refused this reader). */
  readonly factory?: ReactNode
  /** owr-s2-10 (O12): the factory's people given to this customer, as faces beside the customer's (null: not read / refused). */
  readonly factoryPeople?: readonly { readonly userId: string; readonly name: string }[] | null
  /** owr-s2-18 (S2-23; prototype rec.js:232): the answer line's door to People › People by customer, for who keeps it; null: none. */
  readonly byCustomerHref?: string | null
  /** N22 (session 6): the customer does not share its addresses, e-mails and phones with this reader (a designer). */
  readonly detailsHidden?: boolean
}

/** The section a chip opens. */
const SECTION_OF: Readonly<Record<PeopleChip, 'people' | 'addresses'>> = { check: 'addresses', basis: 'people', expired: 'people', ends: 'people', seats: 'people', noQuotes: 'people', noInvoices: 'people', registered: 'addresses', noRegistered: 'addresses' }

export function PeopleTab(props: PeopleTabProps) {
  return (
    <WithMessages namespaces={PEOPLE_TAB_NAMESPACES}>
      <PeopleTabBody {...props} />
    </WithMessages>
  )
}

function PeopleTabBody({ model, actions, portal, recordHref, mtm, privacy, logins, factory, factoryPeople, byCustomerHref, detailsHidden }: PeopleTabProps) {
  const t = useT('customer-people')
  if (!model)
    return (
      <div className="fw-pt fw-ca">
        <PeopleAnswer answer={null} filter={null} reading />
      </div>
    )
  const refused = model.refuse ? model.addresses.all.find((row) => row.id === model.refuse!.addressId) : undefined
  // A chip opens its section at once, filtered to exactly its rows (pressed again: the filter leaves).
  const onChip = (chip: PeopleChip | null) => {
    actions?.onChip?.(chip)
    // owr-s2-10: the People table lives in the closed "More" now — a chip of the people opens it first
    if (chip && typeof document !== 'undefined' && SECTION_OF[chip] === 'people') document.getElementById(PEOPLE_MORE_ID)?.setAttribute('open', '')
    if (chip && typeof document !== 'undefined') requestAnimationFrame(() => document.getElementById(SECTION_OF[chip])?.scrollIntoView({ block: 'start', behavior: scrollWay() }))
  }
  const all = facesOf(model.people.all, factoryPeople)
  const faces = sectionFacesOf(all, { factory: Boolean(factory), logins: Boolean(logins) }) // everybody stands once
  return (
    <div className="fw-pt fw-ca" data-stand-still="">
      {/* owr-s2-18 (look round 2, S2-23 / C-O12; prototype rec.js:232): the tab's ONE answer line is the design's sentence — "4 people of
          the customer, 3 of the factory work for this customer." — with its People by customer door; no extra line of facts and chips. */}
      <PeopleLine faces={all} byCustomerHref={byCustomerHref} />
      {/* owb-of7 step 3: who of the factory works for this customer, each designer with the menu of their contact: on top, one press away. */}
      {factory}
      {detailsHidden ? <Banner tone="info" title={t('detailsHidden')} /> : null}
      {logins}
      {/* owr-s2-10 (O12; prototype rec.js custBody people): ONE People section of faces — the customer's people who have no card above (the
          factory's stand in theirs, who can sign in on the logins' one); the full table (e-mail, portal, personal data, each person's acts) in ONE closed "More". owr-s2-18:
          the facts and the chips of what waits on us (each a door to exactly its rows) open that "More". */}
      {faces ? <PeopleFaces faces={faces} customer={model.name} onAdd={model.can.manage && model.editable ? actions?.onAddContact : undefined} /> : null}
      <Disclosure id={PEOPLE_MORE_ID} className="fw-ca-more" summary={t('faces.more')}>
        <PeopleAnswer answer={model.answer} filter={model.filter} onChip={onChip} />
        <PeopleSection model={model} actions={actions} recordHref={recordHref} />
      </Disclosure>
      {/* owb-of-lm8 (LOOK MATCH; prototype rec.js custBody people): Addresses | Riders & measurements side by side, each from the top. */}
      <div className="fw-pt-pairs fw-pt-cols">
        <AddressesSection model={model} actions={actions} />
        <RidersSection model={model} actions={actions} />
      </div>
      <PrivacySection model={model} actions={actions} />
      {portal && portal.model.access ? (
        <PortalAccessMessages>
          <PortalDialogs model={portal.model} actions={portal.actions} />
          <PortalStepUp model={portal.model.stepUp} onSubmit={portal.actions?.onStepUp} onClose={portal.actions?.onStepUpClose} />
        </PortalAccessMessages>
      ) : null}
      {mtm?.measurements ? <MeasurementsDialog model={mtm.measurements} actions={mtm.measurementsActions} /> : null}
      {mtm?.link ? <LinkDialog model={mtm.link} can={mtm.can} actions={mtm.linkActions} /> : null}
      {privacy ? <PrivacyWindows model={privacy.model} actions={privacy.actions} /> : null}
      {model.archive ? <ArchiveDialog model={model.archive} customer={model.name} actions={actions} /> : null}
      {model.addRider ? <AddRiderDialog dialog={model.addRider} team={model.name} actions={actions} /> : null}
      {model.team ? <ChangeTeamDialog dialog={model.team} actions={actions} /> : null}
      {model.refuse && refused ? <RefuseAddressDialog dialog={model.refuse} address={refused.address} customer={model.name} actions={actions} /> : null}
    </div>
  )
}
