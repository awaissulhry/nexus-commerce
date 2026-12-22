import { idempotencyKeyFrom } from '../../core/command'
import { actorOf, requireContext } from '../../core/context'
import { defineRoutes } from '../../core/manifest'
import {
  advanceContract,
  allocationsContract,
  closeBlockContract,
  closeSeriesContract,
  createSeriesContract,
  listBlocksContract,
  listSeriesContract,
  missingSeriesContract,
  myBlocksContract,
  overrideCheckContract,
  previewContract,
  reserveBlockContract,
  setStartContract,
  topUpContract,
} from './contract'
import { manifest } from './manifest'
import { checkOverride, previewNumber } from './override'
import { closeBlock, listBlocks, myBlocks, reserveBlock, topUpBlocks } from './scan-ids'
import { advanceSeries, closeSeries, createSeries, listSeries, seriesAllocations, setSeriesStart } from './series'
import { makeMissingSeries } from './start'
import { assertEveryCustomer } from '../auth/every-customer'

/**
 * Number series (platform part): the admin's list, the numbers one series issued with its gap proof (B-W0-28), and its
 * four writes. Numbers are issued by allocateNumber. And the tablets' scan-id blocks: the office's list, reserve and
 * close; the tablet's own list and top-up. Scan ids are taken by allocateScanIds and recorded by useScanIds
 * (scan-ids.ts) inside the modules' commands.
 */
export default defineRoutes('numbering', manifest, async (app) => {
  app.get('/numbering/series', { schema: listSeriesContract }, async (request) => {
    const actor = actorOf(requireContext(request))
    const series = await request.withClient((client) => listSeries(client, actor, request.query))
    return { series }
  })

  app.post('/numbering/series', { schema: createSeriesContract }, async (request, reply) => {
    const series = await createSeries(request, request.body, idempotencyKeyFrom(request))
    return reply.code(201).send({ series })
  })

  // The series one order needs, only the ones the company has none of (./start).
  app.post('/numbering/series/missing', { schema: missingSeriesContract }, async (request) => makeMissingSeries(request, request.body, idempotencyKeyFrom(request)))

  app.put('/numbering/series/:seriesId/start', { schema: setStartContract }, async (request) => {
    const series = await setSeriesStart(request, request.params.seriesId, request.body, idempotencyKeyFrom(request))
    return { series }
  })

  app.post('/numbering/series/:seriesId/advance', { schema: advanceContract }, async (request) => {
    const series = await advanceSeries(request, request.params.seriesId, request.body, idempotencyKeyFrom(request))
    return { series }
  })

  app.get('/numbering/series/:seriesId/allocations', { schema: allocationsContract }, async (request) => {
    // fix-pr-8 (the brand wall): a series' gap proof lists the record each number went to — every customer's documents: a view
    // that mixes customers. The series list itself (its next numbers, read by Sales) stays everyone's.
    assertEveryCustomer(request, 'numbering.view')
    const actor = actorOf(requireContext(request))
    return request.withClient((client) => seriesAllocations(client, actor, request.params.seriesId, request.query.limit))
  })

  app.post('/numbering/series/:seriesId/close', { schema: closeSeriesContract }, async (request) => {
    const series = await closeSeries(request, request.params.seriesId, request.body, idempotencyKeyFrom(request))
    return { series }
  })

  app.get('/numbering/blocks', { schema: listBlocksContract }, async (request) => {
    const actor = actorOf(requireContext(request))
    const blocks = await request.withClient((client) => listBlocks(client, actor, request.query))
    return { blocks }
  })

  app.post('/numbering/blocks', { schema: reserveBlockContract }, async (request, reply) => {
    const block = await reserveBlock(request, request.body, idempotencyKeyFrom(request))
    return reply.code(201).send({ block })
  })

  app.post('/numbering/blocks/:blockId/close', { schema: closeBlockContract }, async (request) => {
    const block = await closeBlock(request, request.params.blockId, request.body, idempotencyKeyFrom(request))
    return { block }
  })

  app.get('/numbering/floor/blocks', { schema: myBlocksContract }, async (request) => myBlocks(request))

  app.post('/numbering/floor/blocks/top-up', { schema: topUpContract }, async (request) => topUpBlocks(request, request.body.kinds, idempotencyKeyFrom(request)))

  // B-W2b-24 (PLT-125): the number preview, and the check of a migrated document's typed number (read only).
  app.get('/numbering/preview', { schema: previewContract }, async (request) => previewNumber(request, request.query))
  app.post('/numbering/override/check', { schema: overrideCheckContract }, async (request) => checkOverride(request, request.body))
})
