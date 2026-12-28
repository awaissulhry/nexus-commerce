import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

/** One truth for A+ and Brand Story: one file writes the tables, one file writes at Amazon, and nobody writes the old BrandStory
 *  tables any more. A new writer fails here and names itself. */
const src = fileURLToPath(new URL('../../', import.meta.url))
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [join(dir, entry.name)] : [])
const hits = (pattern: RegExp) => files(src).filter(file => pattern.test(readFileSync(file, 'utf8'))).map(file => relative(src, file)).sort()
const WRITE = '(?:create|createMany|update|updateMany|upsert|delete|deleteMany)'

it('one file writes the A+ tables', () => { expect(hits(new RegExp(`\\.aPlus(?:Content|Module|ContentAsin|ContentVersion)\\.${WRITE}\\(`))).toEqual(['services/aplus/aplus-store.service.ts']) })
it('nobody writes the old Brand Story tables', () => { expect(hits(new RegExp(`\\.brandStory(?:Module|Version)?\\.${WRITE}\\(`))).toEqual([]) })
it('raw SQL does not write them either', () => { expect(hits(/(?:INSERT INTO|UPDATE|DELETE FROM)\s+"(?:APlus(?:Content|Module)|BrandStory)/i)).toEqual([]) })
it('one file calls Amazon’s A+ writes', () => { expect(hits(/\b(?:createContentDocument|updateContentDocument|postContentDocumentAsinRelations|postContentDocumentApprovalSubmission|postContentDocumentSuspendSubmission|uploadAplusImages)\(/).filter(f => !/aplus-(?:client|images)\.ts$/.test(f))).toEqual(['services/aplus/aplus-write.ts']) })
