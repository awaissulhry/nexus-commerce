import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { askForPaper } from './ask'
import { askPaperContract, missingContract } from './contract'
import { manifest } from './manifest'
import { missingPapers } from './missing'

export default defineRoutes('compliance.missing', manifest, async (app) => {
  app.get('/compliance/missing', { schema: missingContract }, async (request) => missingPapers(request, request.query))
  app.post('/compliance/missing/ask', { schema: askPaperContract }, async (request) => askForPaper(request, request.body, idempotencyKeyFrom(request)))
})
