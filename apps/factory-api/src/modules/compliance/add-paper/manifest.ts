import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/** Read by who reads a product's Compliance tab (./read.ts asks it); the upload itself is product/compliance's own route and right. */
export const manifest = defineManifest({
  'GET /compliance/papers-to-add': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
