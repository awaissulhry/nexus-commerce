import { defineManifest } from '../../../core/manifest'

/**
 * The repairs in one list (office): read with plant.view, pressed by a technician with plant.jobs.work; the handlers ask the right of
 * every step a press takes over the machine's company and site (`record`). A machine marked unsafe also asks plant.signSafe and a fresh code.
 */
export const manifest = defineManifest({
  'GET /plant/repairs': { audiences: ['office'], permission: 'plant.view', scope: 'record' },
  'POST /plant/repairs/:repairId/go': { audiences: ['office'], permission: 'plant.jobs.work', scope: 'record' },
  'POST /plant/repairs/:repairId/not-going': { audiences: ['office'], permission: 'plant.jobs.work', scope: 'record' },
  'POST /plant/repairs/:repairId/wait': { audiences: ['office'], permission: 'plant.jobs.work', scope: 'record' },
  'POST /plant/repairs/:repairId/part-here': { audiences: ['office'], permission: 'plant.jobs.work', scope: 'record' },
  'POST /plant/repairs/:repairId/works-again': { audiences: ['office'], permission: 'plant.jobs.work', scope: 'record' },
  'POST /plant/repairs/:repairId/open-again': { audiences: ['office'], permission: 'plant.jobs.work', scope: 'record' },
})
