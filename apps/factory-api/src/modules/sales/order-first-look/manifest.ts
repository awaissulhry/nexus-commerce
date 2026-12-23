import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * An order's first look (./facts.ts): several small questions about one order in one answer. Any signed-in office person may ask, as they may open the
 * order's address; what the answer holds is decided fact by fact, by the entry of each fact's own route.
 */
export const manifest = defineManifest({
  'GET /sales/orders/:orderId/first-look': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
