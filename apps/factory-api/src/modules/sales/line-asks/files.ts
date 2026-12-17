import type { FactoryClient } from '@nexus/factory-db'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { requestFileActsOf, requestRemovedFilesOf, type FileActsFace } from '../file-acts/acts'
import { askEnded, readAskFiles, type AskFileRow, type AskRow, type AskViewFacts, type RemovedAskFile } from './store'

/**
 * s2-lines-tabs with session 3's files like Gmail (N11 / N31): the files of an order's new-line asks for both doors — the ones there, who
 * sent each and what the reader may change, and the ones taken out with "Put back". The acts are session 3's own routes (POST
 * …/files/:fileId/remove, put-back, rename, versions: an ask is of the order's file family), so the rules are theirs: the customer its own
 * files only, never one the factory took out, nothing on a closed order; here also nothing on an ask refused or withdrawn and not asked
 * again (store.ts askEnded; file-acts/rules.ts ENDED_ASK). The portal never reads a file whose content is another customer's
 * (contentWalledFor), and nobody without prices one that is priced.
 */

type Run = <R>(work: (client: FactoryClient) => Promise<R>) => Promise<R>

export interface AskFilesReader {
  readonly door: 'portal' | 'office'
  readonly preview: boolean
  readonly actor: Parameters<typeof requestFileActsOf>[1]['actor']
  readonly seesPrices: boolean
  /** The reader's own scope (the portal: its party's rows by row-level security). */
  readonly scoped: Run
  /** The tenant's scope (who sent a file, who took it out: the partner role reads neither). */
  readonly inTenant: Run
}

export async function askFilesOf(reader: AskFilesReader, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, asks: readonly AskRow[]): Promise<Pick<AskViewFacts, 'files' | 'removed' | 'faces'>> {
  const ids = asks.map((ask) => ask.id)
  const found = await reader.scoped(async (client) => ({ live: await readAskFiles(client, ids), gone: await readAskFiles(client, ids, true) }))
  const both = [...found.live, ...found.gone]
  if (both.length === 0) return { files: [], removed: [], faces: new Map() }
  return reader.inTenant(async (client) => {
    const walled = reader.door === 'portal' ? await contentWalledFor(client, order.partyId, both.map((file) => file.id)) : new Set<string>()
    const shown = (file: AskFileRow): boolean => !walled.has(file.id) && (reader.seesPrices || !file.priced)
    const files = found.live.filter(shown)
    const gone = found.gone.filter(shown)
    const byId = new Map(asks.map((ask) => [ask.id, ask]))
    const ended = new Set(reader.door === 'portal' ? ids.filter((id) => askEnded(byId.get(id)!, asks)) : [])
    const faces = new Map<string, FileActsFace>()
    const removed: RemovedAskFile[] = []
    for (const over of [false, true]) {
      const of = (file: AskFileRow): boolean => ended.has(file.recordId) === over
      // Session 3's request twin, read for the order: a request's WITHDRAWN says "nothing changes any more", as an ended ask's files.
      const place = { companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, status: over ? 'WITHDRAWN' : 'ACCEPTED' }
      for (const [id, face] of await requestFileActsOf(client, reader, place, files.filter(of))) faces.set(id, face)
      const facts = await requestRemovedFilesOf(client, reader, place, gone.filter(of))
      for (const file of gone.filter(of)) {
        const fact = facts.get(file.id)
        if (fact) removed.push({ file, removedAt: fact.removedAt, removedBy: fact.removedBy, canPutBack: fact.canPutBack })
      }
    }
    return { files, removed: removed.sort((a, b) => b.removedAt.getTime() - a.removedAt.getTime()), faces }
  })
}
