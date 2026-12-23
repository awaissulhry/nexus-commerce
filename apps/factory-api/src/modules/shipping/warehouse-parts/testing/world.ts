import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { localFileStore } from '../../../../adapters/local-files/local'
import { createFilesRuntime, useFiles } from '../../../../platform/files/service'
import { createGateway } from '../../../../platform/gateway/gateway'
import { testRedis } from '../../../../platform/outbox/testing'
import { createSecretsService } from '../../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../../platform/secrets/local'
import { packagesWorld, type World } from '../../packages/testing/world'

/** The world of the packages with a made-up warehouse of ours, where boxes of three garments come to lie. */
export interface WarehouseWorld extends World {
  readonly warehouseId: string
  /** Three garments of the customer's second order (two BLK 50, one RED 52), left with the way to our warehouse, arrived there. */
  boxInWarehouse(arrives?: boolean, withNote?: boolean): Promise<string>
}

export async function warehouseWorld(namespace: string): Promise<WarehouseWorld> {
  const w = await packagesWorld(namespace)
  const warehouseId = newId()
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
  await w.force(`INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'WH-DEMO', 'name', 'Demo warehouse', 'kind', 'WAREHOUSE', 'address', '{"line1": "Demo Street 9", "postalCode": "20100", "city": "Milano", "country": "IT"}'::jsonb) FROM "Site" s WHERE s.id = $2))`, [warehouseId, w.siteId])
  const redis = testRedis()
  const connection = redis.connect()
  const localRoot = mkdtempSync(join(tmpdir(), `${namespace}-`))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 40 WHERE "lineId" = ANY ($1::uuid[])`, [Object.values(w.lines.alpha2)])
  await w.admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [w.companyId])
  await w.filePapers()
  const boxInWarehouse = async (arrives = true, withNote = true): Promise<string> => {
    const cells = [await w.release(w.lines.alpha2.BLK, '50', 2), await w.release(w.lines.alpha2.RED, '52', 1)]
    const made = await w.office('warehouse', 'POST', '/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cells[0]!, quantity: 2 }, { workOrderSizeId: cells[1]!, quantity: 1 }], destination: { kind: 'OUR_WAREHOUSE', siteId: warehouseId } })
    expect(made.status, made.text).toBe(201)
    const id = made.body.shipment.id as string
    if (!withNote) expect((await w.office('warehouse', 'PUT', `/shipping/shipments/${id}/ddt-required`, { required: false, reason: 'an immediate invoice travels' })).status).toBe(200)
    const left = await w.office('warehouse', 'POST', `/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '6' }], transport: { kind: 'OUR_DRIVER' }, leaves: true })
    expect(left.status, left.text).toBe(200)
    if (arrives) expect((await w.office('warehouse', 'POST', `/shipping/shipments/${id}/arrived`, {})).status).toBe(200)
    return id
  }
  return {
    ...w,
    warehouseId,
    boxInWarehouse,
    close: async () => {
      useFiles(undefined)
      await w.close()
      await redis.cleanup()
      rmSync(localRoot, { recursive: true, force: true })
    },
  }
}
