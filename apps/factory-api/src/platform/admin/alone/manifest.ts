import { defineManifest } from '../../../core/manifest'

/** The switch "alone" of a company: read by who sees the company, changed by who keeps its settings (on with a fresh code). */
export const manifest = defineManifest({
  'GET /org/companies/:companyId/alone': { audiences: ['office'], permission: 'companies.view', scope: 'record' },
  'PUT /org/companies/:companyId/alone': { audiences: ['office'], permission: 'companies.manage', scope: 'record' },
  'GET /org/companies/:companyId/alone/mine': { audiences: ['office'], permission: 'home.view', scope: 'record' },
  'POST /org/companies/:companyId/alone/looked': { audiences: ['office'], permission: 'audit.read', scope: 'record' },
})
