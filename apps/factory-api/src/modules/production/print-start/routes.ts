import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { drawingPagesContract, materialsAtPrintContract, printAndStartContract, printDrawingContract, printNeedsContract, printStartPreviewContract, setDrawingPagesContract, takePrintBackContract } from './contract'
import { printDrawing } from './drawing'
import { manifest } from './manifest'
import { materialsAtPrint } from './materials'
import { printNeeds } from './needs'
import { readDrawingPages, setDrawingPages } from './pages'
import { printStartPreview } from './preview'
import { printAndStart } from './start'
import { takePrintBack } from './take-back'

/**
 * "Print and start the work" (owb- order workflow, S3 ss2 step 2.2): what it would do now, and the ONE command that makes the
 * missing work orders, releases them, makes the baskets where the site makes them at print and records the FIRST print. "Print
 * again" and the print sheet are ../prints.
 */
export default defineRoutes('production.printStart', manifest, async (app) => {
  app.get('/production/print-start/needs', { schema: printNeedsContract }, async (request) => printNeeds(request))
  app.get('/production/orders/:orderId/print-start', { schema: printStartPreviewContract }, async (request) => printStartPreview(request, request.params.orderId))

  app.get('/production/orders/:orderId/print-start/materials', { schema: materialsAtPrintContract }, async (request) => materialsAtPrint(request, request.params.orderId))

  app.post('/production/orders/:orderId/print-and-start', { schema: printAndStartContract }, async (request) => printAndStart(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  app.get('/production/orders/:orderId/drawing-pages', { schema: drawingPagesContract }, async (request) => readDrawingPages(request, request.params.orderId))

  app.put('/production/orders/:orderId/drawing-pages', { schema: setDrawingPagesContract }, async (request) => setDrawingPages(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  app.post('/production/orders/:orderId/print-drawing', { schema: printDrawingContract }, async (request) => printDrawing(request, request.params.orderId, request.body.fileIds, idempotencyKeyFrom(request)))

  app.post('/production/orders/:orderId/print-start/take-back', { schema: takePrintBackContract }, async (request) => takePrintBack(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
})
