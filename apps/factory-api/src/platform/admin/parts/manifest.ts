import { defineManifest } from '../../../core/manifest'

/** The parts of the app a company uses: who may see the company reads them, who may change the company chooses them. */
export const manifest = defineManifest({
  'GET /org/companies/:companyId/parts': { audiences: ['office'], permission: 'companies.view', scope: 'record' },
  'PUT /org/companies/:companyId/parts/:part': { audiences: ['office'], permission: 'companies.manage', scope: 'record' },
})
