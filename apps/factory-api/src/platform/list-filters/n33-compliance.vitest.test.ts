import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { DECLARATION_FILTERS, LOT_TEST_FILTERS, TECHNICAL_FILE_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import type { CommandCaller } from '../../core/command'
import { listDeclarations } from '../../modules/compliance/declarations/read'
import { listFiles } from '../../modules/compliance/techfiles/files'
import { countLots, listLots } from '../../modules/quality/lab/lots'
import { askOnlyCaller, askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — every way the bars of the compliance lists can ask is a question the database knows, on the page and on its tiles (no
 * database here: what they find is the *.pg tests'). An unknown field is refused, never dropped.
 */

const { client } = askOnlyClient()
type Ask = (caller: CommandCaller, f: string) => Promise<unknown>

const LISTS: readonly [ListFilterSpec, right: string, Ask, ...Ask[]][] = [
  [TECHNICAL_FILE_FILTERS, 'compliance.certificates.view', (caller, f) => listFiles(caller as never, { f })],
  [DECLARATION_FILTERS, 'compliance.certificates.view', (caller, f) => listDeclarations(caller, { f }), (caller, f) => listDeclarations(caller, { f, recent: 'SUPERSEDED', limit: 10, skip: 10 })],
  [LOT_TEST_FILTERS, 'quality.lots.view', (caller, f) => listLots(caller, { f, view: 'waiting', limit: 10 }), (caller, f) => countLots(caller, { f, q: 'L' })],
]

describe('N33 — the compliance lists', () => {
  for (const [spec, right, ...asks] of LISTS) {
    it(`${spec.list} answers every field and refuses an unknown one`, async () => {
      const caller = askOnlyCaller(client, [right] as never)
      for (const ask of asks) {
        for (const f of everyAsk(spec)) await expect(ask(caller, f), f).resolves.toBeDefined()
        await expect(ask(caller, 'notAField:X')).rejects.toThrow(/does not know one of these filters/)
      }
    })
  }
})
