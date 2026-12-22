import { defineManifest } from '../../../core/manifest'

/**
 * Packages: what a customer asks for and the factory's answer. Office: reading with shipping.view over the package's company and customer
 * (`record`: the handler; another customer's package is an unknown one), answering with shipping.packages.answer (the handler), the
 * rules with the shipping settings' rights. Partner: portal.salesOrders.view reads, portal.packages.send acts, over the session's own
 * party (`party`), and only while the company has packages switched on. Floor: shipping.pack reads at the device's own site,
 * shipping.packages.propose swaps and proposes.
 */
const officeRead = { audiences: ['office'], permission: 'shipping.view', scope: 'record' } as const
const officeAnswer = { audiences: ['office'], permission: 'shipping.packages.answer', scope: 'record' } as const
/** One person packs one box: the office and the floor alike, for every shipment. */
const pack = { audiences: ['office', 'floor'], permission: 'shipping.pack', scope: 'record' } as const
const read = { audiences: ['partner'], permission: 'portal.salesOrders.view', scope: 'party' } as const
const send = { audiences: ['partner'], permission: 'portal.packages.send', scope: 'party' } as const

export const manifest = defineManifest({
  'GET /shipping/packages': officeRead,
  'POST /shipping/packages': officeAnswer,
  'GET /shipping/packages/pieces': officeAnswer,
  'GET /shipping/packages/:packageId': officeRead,
  'POST /shipping/packages/:packageId/yes': officeAnswer,
  'POST /shipping/packages/:packageId/change': officeAnswer,
  'POST /shipping/packages/:packageId/no': officeAnswer,
  'POST /shipping/packages/:packageId/take-back': officeAnswer,
  'POST /shipping/packages/:packageId/open-again': officeAnswer,
  'POST /shipping/packages/:packageId/undo': officeAnswer,
  'POST /shipping/packages/:packageId/stop': officeAnswer,
  'GET /shipping/package-rules': { audiences: ['office'], permission: 'shipping.settings.view', scope: 'record' },
  'PUT /shipping/package-rules': { audiences: ['office'], permission: 'shipping.settings.manage', scope: 'record' },

  'GET /shipping/packer/:shipmentId': pack,
  'POST /shipping/packer/:shipmentId/open': pack,
  'POST /shipping/packer/:shipmentId/leave': pack,

  'GET /portal/packages': read,
  'GET /portal/packages/pieces': read,
  'GET /portal/packages/:packageId': read,
  'POST /portal/packages/price': send,
  'POST /portal/packages': send,
  'PUT /portal/packages/:packageId': send,
  'POST /portal/packages/:packageId/take-back': send,
  'POST /portal/packages/:packageId/answer': send,
  'POST /portal/packages/:packageId/undo': send,
  'POST /portal/packages/:packageId/stop': send,
  'POST /portal/packages/:packageId/label': send,
  'POST /portal/packages/:packageId/label/:fileId/complete': send,

  'GET /floor/packages': { audiences: ['floor'], permission: 'shipping.pack', scope: 'record' },
  'GET /floor/packages/:packageId/piece': { audiences: ['floor'], permission: 'shipping.pack', scope: 'record' },
  'POST /floor/packages/:packageId/swap': { audiences: ['floor'], permission: 'shipping.packages.propose', scope: 'record' },
  'POST /floor/packages/:packageId/propose': { audiences: ['floor'], permission: 'shipping.packages.propose', scope: 'record' },
  'POST /floor/packages/:packageId/undo': { audiences: ['floor'], permission: 'shipping.packages.propose', scope: 'record' },
})
