import { SECURITY_SETTINGS_MANAGE } from '@nexus/factory-domain/auth/sessions/permissions'
import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Settings: one read over facts with rights of their own (bank accounts, mail, office people, roles, papers, sites, prints). The manifest
 * names one permission per route, so the handler asks each part's (`SIGNED_IN`) and answers null for a part that is not the reader's.
 */
export const manifest = defineManifest({
  'GET /admin/settings': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  // Of those who hold it only the Owner: the handler asks (./outside-files).
  'PUT /admin/settings/outside-files': { audiences: ['office'], permission: SECURITY_SETTINGS_MANAGE, scope: 'record' },
})
