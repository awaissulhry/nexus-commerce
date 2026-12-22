import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * "Get the factory ready": one read and one press over parts with rights of their own (number series, size lists, departments, floor
 * rules, machine types). The manifest names one permission per route, so the handler asks each part's (`SIGNED_IN`): the read answers
 * null for a part that is not the person's, the press leaves out what they may not do and refuses when nothing is left.
 */
export const manifest = defineManifest({
  'GET /admin/setup': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  'POST /admin/setup/fill': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
