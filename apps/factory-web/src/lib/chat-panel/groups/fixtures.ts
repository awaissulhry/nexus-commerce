import { createElement, type ReactElement } from 'react'
import { defineDesignScreen } from '../../design/design-screen'
import { BRAND_BETA } from '../../testing/two-brands'
import { DEMO_PEOPLE, officeFace } from '../profile/fixtures'
import { chipsOf, type CustomerOption } from './model'
import { NewGroupButtonView } from './view/NewGroupButton'
import { NewGroupFormView, type NewGroupFormModel } from './view/NewGroupForm'

/**
 * SCR-006-groups — owr-s1-6 step 6.1: the list head's "New group" and the form under the head (prototype chat.js:108-113; look rows r14
 * (the buyer) and r15 (the owner, with the Customer select)). Made-up data only: the customer is Brand Beta (the reader of the two-brand
 * wall), the people the prototype's invented names. Nothing of Brand Alpha appears.
 */

export interface GroupsCase {
  readonly pressed: boolean
  /** null: only the button (the form is closed). */
  readonly form: NewGroupFormModel | null
}

const CUSTOMERS: readonly CustomerOption[] = [
  { id: '0190f0e2-6161-7000-8000-000000000001', name: BRAND_BETA.tradeName },
  { id: '0190f0e2-6161-7000-8000-000000000002', name: 'Demo Riders Club' },
]
const portalPick = chipsOf([{ ...DEMO_PEOPLE.bianca, you: true }, DEMO_PEOPLE.dario, DEMO_PEOPLE.fiona, DEMO_PEOPLE.rico, DEMO_PEOPLE.sam, DEMO_PEOPLE.dina, DEMO_PEOPLE.sara])
const officePick = chipsOf([DEMO_PEOPLE.bianca, DEMO_PEOPLE.dario, DEMO_PEOPLE.fiona, DEMO_PEOPLE.rico, officeFace(DEMO_PEOPLE.sam), officeFace(DEMO_PEOPLE.dina), officeFace(DEMO_PEOPLE.sara), { ...officeFace(DEMO_PEOPLE.otto), you: true }])

const form = (more: Partial<NewGroupFormModel>): NewGroupFormModel => ({ door: 'portal', customers: [], partyId: null, name: '', chips: portalPick, picks: [], held: 'groups.nameNeeded', refusal: null, ...more })

function GroupsDesign({ model }: { readonly model: GroupsCase }): ReactElement {
  return createElement(
    'div',
    { style: { inlineSize: 'min(400px, 100%)', border: '1px solid var(--nds-border-subtle)' } },
    createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', padding: '8px 10px' } }, createElement(NewGroupButtonView, { pressed: model.pressed })),
    model.form ? createElement(NewGroupFormView, { model: model.form }) : null,
  )
}

export const designScreen = defineDesignScreen<GroupsCase>({
  screen: 'SCR-006-groups',
  title: 'New group: the list head’s button and the form',
  view: GroupsDesign,
  part: true,
  cases: [
    { id: 'button', label: 'The button, the form closed', model: { pressed: false, form: null } },
    {
      id: 'portal-picked',
      label: 'The buyer: "Samples 2028", Dario and Sam picked (r14)',
      model: { pressed: true, form: form({ name: 'Samples 2028', picks: [DEMO_PEOPLE.dario.userId!, DEMO_PEOPLE.sam.userId!], held: null }) },
      note: 'No Customer select; the lock note "You pick from your own people and the factory people for your brand. You can change it later."',
    },
    {
      id: 'office-picked',
      label: 'The owner: the Customer select first, Bianca and Sam picked (r15)',
      model: { pressed: true, form: form({ door: 'office', customers: CUSTOMERS, partyId: CUSTOMERS[0]!.id, name: 'Samples 2028', chips: officePick, picks: [DEMO_PEOPLE.bianca.userId!, DEMO_PEOPLE.sam.userId!], held: null }) },
    },
    { id: 'portal-empty', label: 'The form just opened: no name yet (Start held)', model: { pressed: true, form: form({}) } },
    { id: 'office-nobody', label: 'A customer with no people yet', model: { pressed: true, form: form({ door: 'office', customers: CUSTOMERS, partyId: CUSTOMERS[1]!.id, chips: [] }) } },
    { id: 'office-reading', label: 'Reading the customers and the people', model: { pressed: true, form: form({ door: 'office', customers: null, chips: null }) } },
    { id: 'pick-failed', label: 'The people could not be read', model: { pressed: true, form: form({ chips: 'failed' }) } },
    { id: 'refused-name', label: 'A refusal: the name', model: { pressed: true, form: form({ name: 'x'.repeat(60), held: null, refusal: 'groups.refused.name' }) } },
    { id: 'refused-customer', label: 'A refusal: the customer is out of reach', model: { pressed: true, form: form({ door: 'office', customers: CUSTOMERS, partyId: CUSTOMERS[0]!.id, name: 'Samples 2028', chips: officePick, held: null, refusal: 'groups.refused.customer' }) } },
  ],
})
