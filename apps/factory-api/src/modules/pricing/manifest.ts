import { defineManifest } from '../../core/manifest'

/**
 * The agreed prices (lane owr-, S4; owr-s4-1, owr-s4-2): the ONE price function's routes. owr-s4-1 step 1.4: one customer's open price
 * asks, office only — pricelists.view over the customer (the handler checks it with can(): another customer is "Customer not found.")
 * and the price grain (the handler: 403 "Shown to people who see prices."). No new permission (BASE-LANDED § 2: the office price
 * pages need pricelists.view AND money.price). A read: no command, no event.
 */
export const manifest = defineManifest({
  'GET /pricing/agreed/asks': { audiences: ['office'], permission: 'pricelists.view', scope: 'record' },
})
