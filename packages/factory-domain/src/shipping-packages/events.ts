import { z } from 'zod'
import { defineEvent, livePartyId } from '../events/define'
import { PACKAGE_SIDES, PACKAGE_STATES, STEP_KINDS } from './rules'

/**
 * The events of packages (apps/factory-api modules/shipping/packages). One event for every act, so every screen reads the package again:
 * ids, the act, the state. No name, no address, no word, no price. `partyId`: the customer, for the live wall only (never a live field).
 *
 *   package.moved        an act on a package (its last step): sent, changed, yes, no, taken back, undone, proposed …
 *   package.reminded     a change the customer did not answer for two days: it is reminded, once
 *   shipment.packer_changed  somebody opened a box to pack it, took it over or gave it back: the others' screens say who has it
 *   package_rule.saved   couriers, who pays, ask or tell, or the switch that opens packages for customers
 */
export const events = [
  defineEvent({
    type: 'package.moved',
    context: 'shipping-packages',
    description: "Something happened with a customer's package: it was sent, answered, changed, taken back, or a piece joined it.",
    payload: z.strictObject({
      packageId: z.uuid(),
      stepId: z.uuid(),
      kind: z.enum(STEP_KINDS),
      side: z.enum(PACKAGE_SIDES),
      from: z.enum(PACKAGE_STATES).nullable(),
      to: z.enum(PACKAGE_STATES),
      partyId: livePartyId(),
    }),
    live: { permission: 'shipping.view', floor: 'shipping.pack', fields: ['packageId', 'kind', 'to'] },
  }),
  defineEvent({
    type: 'package.reminded',
    context: 'shipping-packages',
    description: 'A customer who has not answered a changed package for two days is reminded, once.',
    payload: z.strictObject({ packageId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'shipping.view', fields: ['packageId'] },
  }),
  defineEvent({
    type: 'shipment.packer_changed',
    context: 'shipping-packages',
    description: 'Somebody opened a shipment to pack it, took it over, or gave it back.',
    payload: z.strictObject({ shipmentId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'shipping.view', floor: 'shipping.pack', fields: ['shipmentId'] },
  }),
  defineEvent({
    type: 'package_rule.saved',
    context: 'shipping-packages',
    description: 'How packages are sent was set for a company or one of its customers.',
    payload: z.strictObject({ ruleId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'shipping.settings.view', fields: ['ruleId'] },
  }),
] as const
