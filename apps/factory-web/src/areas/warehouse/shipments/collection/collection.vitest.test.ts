import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { Collection } from './api'
import { collectionOf, typedWriteOf, type CollectionModel } from './model'
import { CollectionPart } from './view/CollectionPart'

/**
 * owr-s2-collect (no-stops research § 1 S4; BLOCKS D43 + D43b) — the shipment window records a customer collection: who collected,
 * the plate, the signed delivery note. Before: no screen called `…/collection` (every collection left through "Do it anyway" and stayed
 * incomplete). Made-up data only.
 */

const SEND = { manage: true, upload: true }
const allowed = { allowed: true, refusal: null }
const refused = (code: 'NOT_PACKED' | 'LEFT' | 'CANCELLED' | 'NOT_COLLECTED' | 'INCOMPLETE') => ({ allowed: false, refusal: { code, message: 'x' } })

const read = (over: Partial<Collection> = {}, status = 'PACKED'): Collection => ({
  shipment: { id: 'sh-1', number: 'SH-2026-0040', status, version: 4, transportBy: 'RECIPIENT', shippedAt: null, deliveredAt: null },
  applies: true,
  collectedByName: null,
  vehiclePlate: null,
  signature: null,
  missing: ['NAME', 'PLATE', 'SIGNATURE'],
  may: { record: allowed, leave: refused('INCOMPLETE') },
  ...over,
})
const DDT = { id: '00000000-0000-4000-8000-00000000d001', name: 'ddt-signed.pdf', contentType: 'application/pdf', sizeBytes: 1200 }

const edits = (model: CollectionModel | null) => (model?.rows ?? []).map((row) => `${row.part}:${row.edit ? 'edit' : (row.value ?? '—')}`)

describe('the collection, what the window draws (pure)', () => {
  it('only when the customer collects', () => {
    expect(collectionOf(null, SEND)).toBeNull()
    expect(collectionOf(read({ applies: false }), SEND)).toBeNull()
  })

  it('packed at the dock: every part is a field, and a set one may still be corrected', () => {
    expect(edits(collectionOf(read(), SEND))).toEqual(['NAME:edit', 'PLATE:edit', 'SIGNATURE:edit'])
    const some = collectionOf(read({ collectedByName: 'Mario Demo', missing: ['PLATE', 'SIGNATURE'] }), SEND)
    expect(edits(some)).toEqual(['NAME:edit', 'PLATE:edit', 'SIGNATURE:edit'])
    expect(some?.missing).toEqual(['PLATE', 'SIGNATURE'])
    expect(some?.held).toBeNull()
  })

  it('after the goods left (D43b): only a part still missing is a field; a part set is its words', () => {
    const left = collectionOf(read({ collectedByName: 'Mario Demo', vehiclePlate: 'AB123CD', missing: ['SIGNATURE'] }, 'SHIPPED'), SEND)
    expect(left?.left).toBe(true)
    expect(edits(left)).toEqual(['NAME:Mario Demo', 'PLATE:AB123CD', 'SIGNATURE:edit'])
    const done = collectionOf(read({ collectedByName: 'Mario Demo', vehiclePlate: 'AB123CD', signature: DDT, missing: [], may: { record: refused('LEFT'), leave: allowed } }, 'DELIVERED'), SEND)
    expect(edits(done)).toEqual(['NAME:Mario Demo', 'PLATE:AB123CD', 'SIGNATURE:ddt-signed.pdf'])
    expect(done?.held).toBeNull()
  })

  it('a missing part nobody may fill here says why: the right, the upload right, a draft, a cancelled shipment', () => {
    expect(collectionOf(read(), { manage: false, upload: true })?.held).toBe('noRight')
    const noUpload = collectionOf(read(), { manage: true, upload: false })
    expect(edits(noUpload)).toEqual(['NAME:edit', 'PLATE:edit', 'SIGNATURE:—'])
    expect(noUpload?.held).toBe('noUpload')
    expect(collectionOf(read({ may: { record: refused('NOT_PACKED'), leave: refused('INCOMPLETE') } }, 'DRAFT'), SEND)?.held).toBe('notPacked')
    expect(collectionOf(read({ may: { record: refused('CANCELLED'), leave: refused('INCOMPLETE') } }, 'CANCELLED'), SEND)?.held).toBe('cancelled')
  })

  it('a typed part is sent only when it changed (the plate in any case is the same plate); emptied before leaving: cleared', () => {
    expect(typedWriteOf('NAME', '  Mario   Demo ', null)).toEqual({ collectedByName: 'Mario Demo' })
    expect(typedWriteOf('NAME', 'Mario Demo', 'Mario Demo')).toBeNull()
    expect(typedWriteOf('PLATE', 'ab123cd', 'AB123CD')).toBeNull()
    expect(typedWriteOf('PLATE', 'ab 123 cd', null)).toEqual({ vehiclePlate: 'ab 123 cd' })
    expect(typedWriteOf('NAME', '', null)).toBeNull()
    expect(typedWriteOf('PLATE', ' ', 'AB123CD')).toEqual({ vehiclePlate: null })
  })
})

describe('the collection part, drawn in both languages', () => {
  const draw = (locale: (typeof LOCALES)[number], model: CollectionModel) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shipment-window', 'shipments']) }, createElement(CollectionPart, { model, busy: false, actions: {} })))

  it('the three parts, "Attach the signed delivery note…" and what is still missing', () => {
    const html = draw('en', collectionOf(read({ collectedByName: 'Mario Demo', missing: ['PLATE', 'SIGNATURE'] }), SEND)!)
    for (const words of ['Who collected', 'Plate', 'Signed delivery note', 'Attach the signed delivery note…', 'Still missing: the plate, the signed delivery note.']) expect(html).toContain(words)
    expect(html).toContain('value="Mario Demo"')
    const it = draw('it', collectionOf(read(), SEND)!)
    for (const words of ['Chi ha ritirato', 'Targa', 'DDT firmato', 'Allega il DDT firmato…']) expect(it).toContain(words)
  })

  it('after leaving, complete: the words and the DDT to open, no field, no attach', () => {
    const html = draw('en', collectionOf(read({ collectedByName: 'Mario Demo', vehiclePlate: 'AB123CD', signature: DDT, missing: [], may: { record: refused('LEFT'), leave: allowed } }, 'DELIVERED'), SEND)!)
    expect(html).toContain('Mario Demo')
    expect(html).toContain('ddt-signed.pdf')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('Still missing')
  })

  it('every word exists in en and it', () => {
    const keys = ['collect.title', 'collect.part.NAME', 'collect.part.PLATE', 'collect.part.SIGNATURE', 'collect.placeholder.NAME', 'collect.placeholder.PLATE', 'collect.none', 'collect.attach', 'collect.replace', 'collect.missing', 'collect.missingPart.NAME', 'collect.missingPart.PLATE', 'collect.missingPart.SIGNATURE', 'collect.held.noRight', 'collect.held.noUpload', 'collect.held.notPacked', 'collect.held.cancelled', 'collect.held.notCollected', 'collect.saved', 'collect.attached', 'collect.failed']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale]['shipment-window']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('the window wires it (source)', () => {
  const container = readFileSync(new URL('../window/ShipmentWindow.tsx', import.meta.url), 'utf8')
  const view = readFileSync(new URL('../window/view/ShipmentWindowView.tsx', import.meta.url), 'utf8')

  it('read only when the customer collects; a failed read is said in its place, never drawn as "nothing recorded"', () => {
    expect(container).toContain("shipment.transportBy === 'RECIPIENT' ? answered(readCollection(api, shipmentId), readProblem) : Promise.resolve(null)")
    expect(view).toContain("model.collectionFailed ? (\n                <ReadFailed title={t('collect.failed')}")
  })

  it('every write is ONE PUT at the shipment version; the signed delivery note is uploaded as a file of the shipment first', () => {
    expect(container).toContain('recordCollection(api, row.id, { version: row.version, ...body }, key())')
    expect(container).toContain('const fileId = await uploadSignedDdt(api, { id: row.id, companyId: row.companyId }, file)')
    expect(container).toContain('await recordCollection(api, row.id, { version: row.version, signatureFileId: fileId }, key())')
    expect(container).toContain("collectionOf(reads?.collection ?? null, { manage: rights.send, upload: session.permissions.includes('files.upload') })")
  })
})
