import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { rememberReads } from './remember-reads'

/** A client that counts what reaches it; its rows change when something is written. */
const world = () => {
  const asked: string[] = []
  let written = 0
  const model = (name: string, columns: readonly string[]) => {
    const call = (what: string) => async (args?: unknown) => {
      asked.push(`${name}.${what}`)
      if (/create|update|delete/.test(what)) written++
      if (what === 'findUniqueOrThrow') throw new Error('not there')
      return [{ id: '1', at: new Date(0), written, list: [{ name }], args: JSON.stringify(args) }]
    }
    return { fields: Object.fromEntries(columns.map((one) => [one, {}])), findMany: call('findMany'), findUniqueOrThrow: call('findUniqueOrThrow'), count: call('count'), update: call('update'), create: call('create') }
  }
  const tx = { style: model('style', ['id', 'code']), workOrder: model('workOrder', ['id', 'number']), $queryRaw: async (..._: unknown[]) => (asked.push('raw'), []) }
  const nesting = { ...tx, $transaction: async (work: (one: typeof tx) => unknown) => work(tx) }
  const client = { ...tx, $transaction: async (work: (one: typeof nesting) => unknown) => work(nesting) }
  return { asked, client: client as unknown as FactoryClient }
}
type Tx = Parameters<Parameters<FactoryClient['$transaction']>[0]>[0]
const inOne = <T>(client: FactoryClient, work: (tx: Tx) => Promise<T>): Promise<T> => client.$transaction(work)
const ONE = { where: { id: '1' }, select: { id: true } }

describe('rememberReads', () => {
  it('the same question in one transaction is asked once; another question, or another transaction, is asked', async () => {
    const { asked, client } = world()
    const reads = rememberReads(client)
    await inOne(reads, async (tx) => {
      await tx.workOrder.findMany(ONE)
      await Promise.all([tx.workOrder.findMany(ONE), tx.workOrder.findMany({ ...ONE, where: { id: '2' } }), tx.workOrder.count(), tx.workOrder.findMany(ONE)])
    })
    expect(asked).toEqual(['workOrder.findMany', 'workOrder.findMany', 'workOrder.count'])
    await inOne(reads, (tx) => tx.workOrder.findMany(ONE))
    expect(asked).toHaveLength(4)
    await reads.workOrder.findMany(ONE)
    await reads.workOrder.findMany(ONE)
    expect(asked, 'outside a transaction nothing is remembered').toHaveLength(6)
  })

  it('any write and any raw statement forgets it all, also what was read while the write ran', async () => {
    const { asked, client } = world()
    await inOne(rememberReads(client), async (tx) => {
      const before = await tx.workOrder.findMany(ONE)
      const write = tx.style.update({ where: { id: '1' }, data: { code: 'x' } })
      const during = tx.workOrder.findMany(ONE)
      await Promise.all([write, during])
      const after = await tx.workOrder.findMany(ONE)
      expect([(before[0] as unknown as { written: number }).written, (after[0] as unknown as { written: number }).written]).toEqual([0, 1])
      await tx.$queryRaw`SELECT 1 FROM "WorkOrder" FOR UPDATE`
      await tx.workOrder.findMany(ONE)
    })
    expect(asked.filter((one) => one === 'workOrder.findMany')).toHaveLength(4)
  })

  it('a transaction inside this one shares the memory: what is written in there is read anew out here, during it and after it', async () => {
    const { asked, client } = world()
    await inOne(rememberReads(client), async (tx) => {
      const seen = async () => ((await tx.workOrder.findMany(ONE))[0] as unknown as { written: number }).written
      expect(await seen()).toBe(0)
      await (tx as unknown as FactoryClient).$transaction(async (inner) => {
        await inner.workOrder.findMany(ONE)
        await inner.workOrder.findMany(ONE)
        await inner.workOrder.update({ where: { id: '1' }, data: { number: 'x' } })
        expect(await seen()).toBe(1)
      })
      expect(await seen()).toBe(1)
    })
    expect(asked.filter((one) => one === 'workOrder.findMany'), 'before; inside; after the write; after the inner one').toHaveLength(4)
  })

  it('only answers that decide nothing use it', () => {
    const source = fileURLToPath(new URL('..', import.meta.url))
    const users = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file) && /core\/remember-reads'|\.\/remember-reads'/.test(readFileSync(join(source, file), 'utf8')))
    expect(users.map((file) => file.replaceAll('\\', '/'))).toEqual(['modules/production/print-start/preview.ts'])
  })

  it('each reader gets a copy of its own; a failed read is asked again; a value it cannot write down is never remembered', async () => {
    const { asked, client } = world()
    await inOne(rememberReads(client), async (tx) => {
      const [first] = (await tx.style.findMany(ONE)) as unknown as { list: { name: string }[]; at: Date }[]
      first!.list[0]!.name = 'changed'
      const [second] = (await tx.style.findMany(ONE)) as unknown as { list: { name: string }[]; at: Date }[]
      expect([second!.list[0]!.name, second!.at]).toEqual(['style', new Date(0)])
      await expect(tx.style.findUniqueOrThrow(ONE as never)).rejects.toThrow('not there')
      await expect(tx.style.findUniqueOrThrow(ONE as never)).rejects.toThrow('not there')
      const odd = { where: { id: new (class Odd {})() } } as never
      await tx.style.count(odd)
      await tx.style.count(odd)
    })
    expect(asked).toEqual(['style.findMany', 'style.findUniqueOrThrow', 'style.findUniqueOrThrow', 'style.count', 'style.count'])
  })
})
