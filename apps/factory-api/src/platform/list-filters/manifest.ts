import { defineManifest, SIGNED_IN } from '../../core/manifest'

/**
 * N33: the choices of a filter bar. Office only. The handler asks the LIST's own view right (and a field's own right), and the
 * choices are read through the rows the person may see in that list.
 */
export const manifest = defineManifest({
  'GET /list-filters/:list/:field': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
