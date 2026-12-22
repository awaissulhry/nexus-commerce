import { defineManifest } from '../../../core/manifest'

/**
 * A company from one window, what it still needs, and its way back. A new one needs companies.manage and sites.manage over every company;
 * each part it makes (numbers, places, looks) asks its own right as well and is left out without it. The others ask the company's own.
 */
export const manifest = defineManifest({
  'GET /org/new-company': { audiences: ['office'], permission: 'companies.manage', scope: 'record' },
  'POST /org/new-company': { audiences: ['office'], permission: 'companies.manage', scope: 'record' },
  'GET /org/companies/:companyId/start': { audiences: ['office'], permission: 'companies.view', scope: 'record' },
  'POST /org/companies/:companyId/put-away': { audiences: ['office'], permission: 'companies.manage', scope: 'record' },
  'POST /org/companies/:companyId/open-again': { audiences: ['office'], permission: 'companies.manage', scope: 'record' },
})
