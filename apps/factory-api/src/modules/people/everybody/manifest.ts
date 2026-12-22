import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * People › Everybody (office only). A manifest names one permission; these acts touch up to three registers (the staff record, the floor
 * sign-in, the office login), each kept by its own right. So those routes say `signed-in` and their handler asks every right it needs
 * (./access.ts): the list opens with any of the three reading rights, adding makes only what the person may make.
 */
const registers = { audiences: ['office'], permission: SIGNED_IN, scope: 'record' } as const

export const manifest = defineManifest({
  'GET /people/everybody': registers,
  'GET /people/everybody/add': registers,
  'POST /people/everybody/add': registers,
  'POST /people/everybody/add/take-back': registers,
  'POST /people/everybody/badges': { audiences: ['office'], permission: 'workers.credentials', scope: 'record' },
  'POST /people/employees/:employeeId/floor-sign-in': { audiences: ['office'], permission: 'workers.credentials', scope: 'record' },
  'POST /people/employees/:employeeId/came-back': { audiences: ['office'], permission: 'people.employees.manage', scope: 'record' },
  'POST /people/employees/:employeeId/came-back/take-back': { audiences: ['office'], permission: 'people.employees.manage', scope: 'record' },
})
