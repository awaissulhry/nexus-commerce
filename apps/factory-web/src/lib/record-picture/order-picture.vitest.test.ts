import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE, outsideWordsOf } from '../i18n/messages'
import { everyCase, render, textOf } from '../record-thread/parts/testing'
import { isBatchSource, orderPicturePath, orderPictureSaver, PICTURE_ROUTES, readPictures } from './api'
import { forgetRecord, recordOf, resetPictureCache, want, type ReadPictures } from './cache'
import { designScreen } from './fixtures'
import { errorKindFor } from '../api/errors'
import { isPictureFile, openPictureState, orderPictureViewOf, pictureKindOf, refusedWith, saveRefusalOf, uploadDone, uploadStarted, usedAs, useHeldOf, useStarted, type PictureChoice } from './order-picture'
import { OrderPictureWindowBody, type OrderPictureWindowModel } from './view/OrderPictureWindowView'
import { changedWords, pictureSetOf } from './changed' // N9 (owner round 2026-12-17, Session 3)
import { pictureChangeOutside } from '../order-message/model'
import { pictureWordsFor } from './words'

/**
 * owb-b4 w4.3 (design § 5zi E, § 5zj A; owb-b23 "Shapes" POST …/picture) — the floor's source has no batch route, the command's four
 * doors and its answer parsed with this web's own zod, and the window "The picture of the order": the design vs a chosen file, Save
 * held with its reason (nothing changed, a save or an upload out, a stale version), a refusal in words, the portal's own words.
 * Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const FILES: readonly PictureChoice[] = [
  { fileId: 'f-mock', name: 'mockup-race-suit.pdf', kind: 'mockup', small: { url: 'https://store.example.com/f-mock?sig=1', expiresAt: '2099-01-01T00:00:00.000Z' } },
  { fileId: 'f-pdf', name: 'logo-placement.pdf', kind: 'pdf', small: null },
]
const en = pictureWordsFor('en')
const noop = () => undefined

describe('the floor source and the command', () => {
  it('the floor\'s basket has no batch route: nothing is asked, nothing answers (its host gives the site-stamped picture)', async () => {
    expect(isBatchSource('basket')).toBe(false)
    expect(Object.keys(PICTURE_ROUTES)).not.toContain('basket')
    let asked = 0
    const api = { post: async () => (asked++, { pictures: [], asOf: 'x' }) } as unknown as Parameters<typeof readPictures>[0]
    expect(await readPictures(api, 'basket', ['b-1'])).toEqual([])
    expect(asked).toBe(0)
  })

  it('the four doors of orders.picture.set (owb-b23 b3.2)', () => {
    expect(orderPicturePath('office', 'order', 'o-1')).toBe('/sales/orders/o-1/picture')
    expect(orderPicturePath('office', 'request', 'r-1')).toBe('/sales/order-requests/r-1/picture')
    expect(orderPicturePath('portal', 'order', 'o-1')).toBe('/portal/sales-orders/o-1/picture')
    expect(orderPicturePath('portal', 'request', 'r-1')).toBe('/portal/order-requests/r-1/picture')
  })

  it('the save posts { fileId, version } to the host\'s door; the answer is parsed with this web\'s own zod (a missing pictureSetAt is null)', async () => {
    const posted: unknown[] = []
    const api = { post: async (path: string, init: { body: unknown; schema: { parse: (value: unknown) => unknown } }) => (posted.push({ path, body: init.body }), init.schema.parse({ pictureFileId: 'f-mock', version: 4, extra: 'ignored' })) } as unknown as Parameters<typeof orderPictureSaver>[0]
    const saved = await orderPictureSaver(api, '/sales/orders/o-1/picture')({ fileId: 'f-mock', version: 3 })
    expect(posted).toEqual([{ path: '/sales/orders/o-1/picture', body: { fileId: 'f-mock', version: 3 } }])
    expect(saved).toEqual({ pictureFileId: 'f-mock', pictureSetAt: null, version: 4 })
  })

  it('after a save the record\'s kept picture is forgotten: the next mount reads the new one', async () => {
    resetPictureCache()
    const read: ReadPictures = async (_source, ids) => ids.map((id) => ({ id, styleId: 's', styleCode: 'S', styleName: 'N', styleCount: 1, fileId: null, contentType: null, small: null }))
    await want('order', 'o-1', read)
    expect(recordOf('order', 'o-1')).not.toBeUndefined()
    forgetRecord('order', 'o-1')
    expect(recordOf('order', 'o-1')).toBeUndefined()
    resetPictureCache()
  })
})

// owr-s2-11 (M-115, walks 108 / 109 / 113 / 114; prototype oplus.js coverModal — moved on purpose: radios + Cancel · Save → each act saves
// at once, the foot says Close): "Use as the picture" on a file row, "Back to the design of the first line", "Choose an image or a PDF…".
describe('the window model', () => {
  it('opens on the saved picture: the design or a chosen file; one row per file, "The picture now" on the saved one; Back once a file is it', () => {
    const atDesign = orderPictureViewOf(openPictureState({ fileId: null, version: 3 }, FILES))
    expect(atDesign.rows.map((row) => [row.choice.fileId, row.isNow])).toEqual([['f-mock', false], ['f-pdf', false]])
    expect(atDesign.now).toEqual({ key: 'window.now.design' })
    expect(atDesign.back).toBe(false)
    const atFile = orderPictureViewOf(openPictureState({ fileId: 'f-mock', version: 3 }, FILES))
    expect(atFile.rows.map((row) => row.isNow)).toEqual([true, false])
    expect(atFile.now).toEqual({ key: 'window.now.file', params: { name: 'mockup-race-suit.pdf' } })
    expect(atFile.back).toBe(true)
    expect(orderPictureViewOf(openPictureState({ fileId: 'f-gone', version: 3 }, FILES)).now).toEqual({ key: 'window.now.other' })
    expect(atDesign.rows.map((row) => row.hint.key)).toEqual(['window.kind.mockup', 'window.kind.pdf'])
  })

  it('a use saves at once: it holds every act while it runs, then the saved picture and its version are the new now', () => {
    const atDesign = openPictureState({ fileId: null, version: 3 }, FILES)
    expect(useHeldOf(atDesign)).toBeNull()
    const saving = useStarted(atDesign, 'f-mock')
    expect(useHeldOf(saving)).toEqual({ key: 'window.held.saving' })
    expect(orderPictureViewOf(saving).rows.find((row) => row.choice.fileId === 'f-mock')?.saving).toBe(true)
    expect(orderPictureViewOf(saving).closeHeld).toEqual({ key: 'window.held.closeSaving' })
    const done = usedAs(saving, { fileId: 'f-mock', version: 4 })
    expect(done.now).toEqual({ fileId: 'f-mock', version: 4 })
    expect(done.busy).toBe('idle')
    expect(orderPictureViewOf(done).closeHeld).toBeNull()
    expect(useHeldOf(uploadStarted(atDesign))).toEqual({ key: 'window.held.uploading' })
    // A stale version holds every act (close and open again); out of reach too; another refusal goes with the next act.
    expect(useHeldOf(refusedWith(saving, 'STALE'))).toEqual({ key: 'window.held.stale' })
    expect(useHeldOf(uploadStarted(refusedWith(saving, 'STALE')))).toEqual({ key: 'window.held.stale' })
    expect(useHeldOf(refusedWith(saving, 'GONE'))).toEqual({ key: 'window.held.gone' })
    expect(useHeldOf(refusedWith(saving, 'NOT_ALLOWED'))).toBeNull()
  })

  it('a refusal by the API error\'s kind, in words: 409 stale, 404/403 out of reach, 400 not an allowed file, else it failed', () => {
    expect(['conflict', 'not_found', 'forbidden', 'invalid', 'internal', null].map((kind) => saveRefusalOf(kind))).toEqual(['STALE', 'GONE', 'GONE', 'NOT_ALLOWED', 'FAILED', 'FAILED'])
    const atDesign = openPictureState({ fileId: null, version: 3 }, FILES)
    expect(orderPictureViewOf(refusedWith(atDesign, 'STALE')).refusal).toEqual({ key: 'window.refused.stale' })
    expect(orderPictureViewOf(refusedWith(atDesign, 'UPLOAD_FAILED')).refusal).toEqual({ key: 'window.refused.upload' })
    expect(en('window.refused.stale')).toBe('Someone changed the picture of this order a moment ago. Close the window and open it again to see it.')
    expect(en('window.held.stale')).toBe('The picture changed meanwhile. Close the window and open it again.')
  })

  it('owb-po3.4: the API refuses a file that may not be the picture with 400 validation_failed (it has no 422): said as "not an allowed file"', () => {
    expect(saveRefusalOf(errorKindFor(400, [{ path: 'body.fileId', message: 'validation_failed' }]))).toBe('NOT_ALLOWED')
    expect(saveRefusalOf(errorKindFor(409))).toBe('STALE')
  })

  it('an upload joins the files first (the container then uses it at once); only PNG, JPG, WebP or PDF', () => {
    const uploaded = uploadDone(uploadStarted(openPictureState({ fileId: null, version: 3 }, FILES)), { fileId: 'f-new', name: 'my-photo.png', kind: 'image', small: null })
    expect(uploaded.choices.map((choice) => choice.fileId)).toEqual(['f-new', 'f-mock', 'f-pdf'])
    expect(uploaded.busy).toBe('idle')
    expect([{ type: 'image/png', name: 'a.png' }, { type: 'application/pdf', name: 'a.pdf' }, { type: '', name: 'b.JPG' }, { type: 'image/gif', name: 'c.gif' }, { type: 'text/csv', name: 'sizes.csv' }].map(isPictureFile)).toEqual([true, true, true, false, false])
    expect(pictureKindOf({ type: '', name: 'x.pdf' })).toBe('pdf')
    expect(pictureKindOf({ type: 'image/webp', name: 'x.webp' })).toBe('image')
    const container = readFileSync(join(HERE, 'OrderPictureWindow.tsx'), 'utf8')
    expect(container).toContain('saveAs(choice.fileId, next)')
    expect(container).not.toContain('onClose()\n      },') // a save keeps the window open on the new picture
  })
})

describe('the window drawn', () => {
  const model = (state = openPictureState({ fileId: 'f-mock', version: 3 }, FILES), canUpload = true): OrderPictureWindowModel => ({ open: true, number: 'Your order 12', subject: 'Race suits', record: { source: 'order', recordId: 'o-1' }, view: orderPictureViewOf(state), canUpload })

  it('the design\'s body: now (big) and who sees it, Back, "Choose an image or a PDF…", then a row per file — "Use as the picture" or "The picture now"', () => {
    const html = render(createElement(OrderPictureWindowBody, { model: model(), actions: { onUse: noop, onFiles: noop } }))
    const text = textOf(html)
    expect(text).toContain('mockup-race-suit.pdf')
    expect(text).toContain('Everybody who works on this order sees this picture: you, the office and the floor. The customer decides it; you can set it for the customer.')
    expect(text).toContain('Back to the design of the first line')
    expect(text.indexOf('A picture from your computer or phone')).toBeLessThan(text.indexOf('Or a file of this order'))
    expect(text).toContain('Choose an image or a PDF…')
    expect(text).toContain('PNG, JPG, WebP or PDF. A file with a price is never a picture.')
    expect(text).toContain('A mockup: front and back')
    expect(text).toContain('A PDF: its first page')
    expect(html.match(/type="radio"/g)).toBeNull()
    expect(text.match(/The picture now/g)?.length).toBe(1)
    expect(text.match(/Use as the picture/g)?.length).toBe(1)
    // Several files have the same button: read aloud, it says of which file.
    expect(html).toMatch(/aria-label="Use as the picture · [^"]+\.\w+"/)
    expect(html).toContain('accept="image/png,image/jpeg,image/webp,application/pdf"')
    const atDesign = textOf(render(createElement(OrderPictureWindowBody, { model: model(openPictureState({ fileId: null, version: 3 }, FILES)), actions: { onUse: noop, onFiles: noop } })))
    expect(atDesign).toContain('The design of the first line')
    expect(atDesign).not.toContain('Back to the design of the first line')
  })

  it('walks 109 + 113: the portal order page and the Draft / Sent page give the window an upload ("Choose an image or a PDF…" there too)', () => {
    const order = readFileSync(join(HERE, '../../portal/customer/orders/OrderPage.tsx'), 'utf8')
    expect(order).toContain('upload={mayUploadPicture ? uploadPicture : null}')
    const request = readFileSync(join(HERE, '../../portal/customer/orders/RequestOrderPage.tsx'), 'utf8')
    expect(request).toContain('upload={shown.may.picture && !held ? uploadPicture : null}')
    expect(pictureWordsFor('en', 'outside')('window.who')).toBe('Everybody who works on this order sees this picture: you, the office and the floor. You decide it.')
  })

  it('N9: "Changed by <who>" with its day and time, from the order\'s own read; nobody chose one yet: no such line', () => {
    const body = (changed: OrderPictureWindowModel['changed']) => textOf(render(createElement(OrderPictureWindowBody, { model: { ...model(), changed }, actions: { onUse: noop, onFiles: noop } })))
    const who = changedWords({ name: 'Bianca Brand', at: '2026-12-16T09:42:00Z' }, 'en')
    expect(body(who)).toMatch(/Changed by Bianca Brand ?16 Dec 2026/)
    // The customer's side reads no name of ours: in the reader's language, never the server's English word.
    const ours = changedWords(pictureChangeOutside({ pictureSetBy: { side: 'FACTORY', name: 'The factory' }, pictureSetAt: '2026-12-16T09:42:00Z' }), 'en')
    expect(body(ours)).toMatch(/Changed by the factory ?16 Dec 2026/)
    expect(ours).toMatchObject({ factory: true })
    expect(pictureChangeOutside({ pictureSetBy: { side: 'CUSTOMER', name: 'Bianca Brand' }, pictureSetAt: '2026-12-16T09:42:00Z' })).toEqual({ name: 'Bianca Brand', at: '2026-12-16T09:42:00Z' })
    for (const [locale, words] of [['en', 'Changed by the factory'], ['it', 'Cambiata dalla fabbrica']] as const) expect(pictureWordsFor(locale)('window.changedByFactory')).toBe(words)
    expect(body(changedWords(null, 'en'))).not.toContain('Changed by')
    expect(body(undefined)).not.toContain('Changed by')
    // the two live events name the order or the Draft / Sent order; any other event: none
    expect(pictureSetOf({ type: 'sales_order.picture_set', fields: { orderId: 'o-1' } })).toEqual({ record: 'order', id: 'o-1' })
    expect(pictureSetOf({ type: 'portal_order_request.picture_set', fields: { requestId: 'r-1' } })).toEqual({ record: 'request', id: 'r-1' })
    expect(pictureSetOf({ type: 'sales_order.amended', fields: { orderId: 'o-1' } })).toBeNull()
  })

  it('no upload port: no upload row; no file: says so', () => {
    const html = render(createElement(OrderPictureWindowBody, { model: model(openPictureState({ fileId: null, version: 1 }, []), false), actions: { onUse: noop, onFiles: noop } }))
    expect(textOf(html)).not.toContain('A picture from your computer or phone')
    expect(textOf(html)).toContain('No image and no PDF is on this order yet.')
  })

  it('a refusal is said in a banner (a stale version as a warning, the rest as an alert); a saving row says so and every act waits', () => {
    const atDesign = openPictureState({ fileId: null, version: 3 }, FILES)
    const stale = render(createElement(OrderPictureWindowBody, { model: model(refusedWith(atDesign, 'STALE')), actions: { onUse: noop, onFiles: noop } }))
    expect(stale).toContain('nds-banner warning')
    expect(stale).toContain('role="status"')
    expect(render(createElement(OrderPictureWindowBody, { model: model(refusedWith(atDesign, 'NOT_ALLOWED')), actions: { onUse: noop, onFiles: noop } }))).toContain('role="alert"')
    const saving = render(createElement(OrderPictureWindowBody, { model: model(useStarted(atDesign, 'f-mock')), actions: { onUse: noop, onFiles: noop } }))
    expect(textOf(saving)).toContain('Saving…')
    expect(saving).toContain('aria-description="Saving the picture…"')
  })

  it('the portal reads its own words ("You decide it", voi in Italian); the office keeps "tu"', () => {
    expect(pictureWordsFor('en', 'outside')('window.who')).toContain('You decide it.')
    expect(pictureWordsFor('it', 'outside')('window.who')).toContain('La decidete voi.')
    expect(pictureWordsFor('it')('window.who')).toContain('puoi impostarla tu')
    for (const locale of LOCALES) for (const key of Object.keys(outsideWordsOf(locale, 'record-picture'))) expect(CATALOGUE[locale]['record-picture']?.[key], `${locale} ${key}: an outside word names a key the catalogue has`).toBeTruthy()
  })

  it('every design case draws in both languages with no window key left on screen', () => {
    for (const [locale, id, html] of everyCase(designScreen)) expect(html, `${locale} ${id}`).not.toMatch(/window\.(title|now|held|refused|kind|design|choose|upload|save|cancel|who|isNow|noFiles)/)
  })

  it('the window\'s CSS: layout only, DS tokens, no raw colour', () => {
    expect(readFileSync(join(HERE, 'order-picture.css'), 'utf8')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})
