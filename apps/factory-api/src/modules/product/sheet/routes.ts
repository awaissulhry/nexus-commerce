import { dispositionOf } from '@nexus/factory-domain/files/preview/rules'
import { defineRoutes } from '../../../core/manifest'
import { officeSheetContract, portalSheetContract } from './contract'
import { manifest } from './manifest'
import { officeSheet, portalSheet } from './sheet'

/**
 * owr-s4-5 step 3 (S4; design prod.js:140-143, :180): the product sheet, ONE A4 landscape page as a PDF — the office's and the
 * customer portal's copy (no code, no revision). Downloaded as "<Name>-product-sheet.pdf"; never kept, never a price.
 */
export default defineRoutes('product.sheet', manifest, async (app) => {
  app.get('/product/styles/:styleId/sheet.pdf', { schema: officeSheetContract }, async (request, reply) => {
    const { pdf, fileName } = await officeSheet(request, request.params.styleId, request.query)
    return reply.type('application/pdf').header('content-disposition', dispositionOf('download', fileName)).header('cache-control', 'no-store').send(pdf)
  })
  app.get('/portal/catalogue/:styleId/sheet.pdf', { schema: portalSheetContract }, async (request, reply) => {
    const { pdf, fileName } = await portalSheet(app, request, request.params.styleId)
    return reply.type('application/pdf').header('content-disposition', dispositionOf('download', fileName)).header('cache-control', 'no-store').send(pdf)
  })
})
