import { defineManifest, SIGNED_IN } from '../../core/manifest'

/**
 * N33: the choices of a filter bar. The handler asks the LIST's own view right (and a field's own right), and the choices are read
 * through the rows the person may see in that list. The portal has its own door (./portal.ts): the party is the session's.
 */
export const manifest = defineManifest({
  'GET /list-filters/:list/:field': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  'GET /portal/list-filters/:list/:field': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
})
