import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Every rule of a company in one read. The rules have rights of their own (selling, making, stock, people), so the manifest asks only an
 * office person (`SIGNED_IN`) and each part's own read asks its own: a rule somebody may not read on its page is not in their list.
 */
export const manifest = defineManifest({
  'GET /admin/rules': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
})
