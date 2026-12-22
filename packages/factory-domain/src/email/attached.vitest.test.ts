import { describe, expect, it } from 'vitest'
import { mayGoByMail, namesInMail, type GoingFile } from './attached'

const file = (name: string, contentType: string, ownPaper = false): GoingFile => ({ name, contentType, ownPaper })

describe('a file that leaves with a mail', () => {
  it('gets a neutral name; a paper the app made keeps its own', () => {
    const files = [file('Other Brand jacket.JPG', 'image/jpeg'), file('DDT 12-2026.pdf', 'application/pdf', true), file('Other Brand prices.PDF', 'application/pdf'), file('back.png', 'image/png'), file('no ending', 'application/octet-stream')]
    expect(namesInMail(files, 'en', { recordType: 'SalesOrder', customerSeq: 15 })).toEqual(['Photo 1 of your order 15.jpg', 'DDT 12-2026.pdf', 'File 1 of your order 15.pdf', 'Photo 2 of your order 15.png', 'File 2 of your order 15'])
    expect(namesInMail(files.slice(0, 1), 'it', { recordType: 'SalesOrder', customerSeq: 15 })).toEqual(['Foto 1 del vostro ordine 15.jpg'])
    expect(namesInMail(files.slice(0, 1), 'it', { recordType: 'Inquiry', customerSeq: 7 })).toEqual(['Foto 1 della vostra richiesta 7.jpg'])
    // A supplier's order, or a record without a number of the customer's own: no number of ours is said.
    for (const about of [{ recordType: 'PurchaseOrder', customerSeq: null }, { recordType: 'Quote', customerSeq: null }]) expect(namesInMail(files.slice(0, 1), 'en', about)).toEqual(['Photo 1.jpg'])
  })
  it('does not go when it is a film, or a photo that cannot be cleaned of its place', () => {
    expect([mayGoByMail('video/mp4'), mayGoByMail('video/quicktime')]).toEqual([false, false])
    expect([mayGoByMail('image/jpeg'), mayGoByMail('image/png'), mayGoByMail('application/pdf'), mayGoByMail('image/heic'), mayGoByMail('image/tiff'), mayGoByMail('image/gif')]).toEqual([true, true, true, false, false, false])
  })
})
