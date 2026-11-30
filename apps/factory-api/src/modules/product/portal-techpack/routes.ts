import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { catalogueTechPackDownloadContract, catalogueTechPacksContract } from './contract'
import { manifest } from './manifest'
import { catalogueTechPacks, downloadCatalogueTechPack } from './read'

/**
 * owr-s4-7s step 5 (round 38 techPortalCard): the customer's tech packs on the page of its own design — the Customer PDFs, newest
 * first, and the download of one (logged, a 60 s address).
 */
export default defineRoutes('product.portal-techpack', manifest, async (app) => {
  app.get('/portal/catalogue/:styleId/tech-packs', { schema: catalogueTechPacksContract }, async (request) => catalogueTechPacks(app, request, request.params.styleId))
  app.post('/portal/catalogue/:styleId/tech-packs/:documentId/download', { schema: catalogueTechPackDownloadContract }, async (request) =>
    downloadCatalogueTechPack(app, request, request.params.styleId, request.params.documentId, request.body, idempotencyKeyFrom(request)),
  )
})
