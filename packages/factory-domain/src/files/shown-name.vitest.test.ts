import { describe, expect, it } from 'vitest'
import { officeFileName } from './office-file-names'

describe('the name a customer reads of a file the office sent', () => {
  const jpg = { contentType: 'image/jpeg', originalName: 'Seed Brand B jacket.JPG' }
  it('says what it is, the how-manieth and of which of the customer’s own records; never the uploaded name', () => {
    expect(officeFileName(jpg, 1, { kind: 'ORDER', seq: 15 }, 'en')).toBe('Photo 1 of your order 15.jpg')
    expect(officeFileName(jpg, 2, { kind: 'ORDER', seq: 15 }, 'it')).toBe('Foto 2 del vostro ordine 15.jpg')
    expect(officeFileName({ contentType: 'application/pdf', originalName: 'Seed Brand B.pdf' }, 1, { kind: 'REQUEST', seq: 3 }, 'it')).toBe('Documento 1 della vostra richiesta 3.pdf')
    expect(officeFileName({ contentType: 'audio/webm', originalName: 'voice' }, 4, null, 'en')).toBe('Voice message 4.webm')
    expect(officeFileName(jpg, 1, { kind: 'QUOTE', seq: null }, null)).toBe('Photo 1.jpg')
  })
  it('keeps the ending a program opens it by; an ending that is free text goes', () => {
    expect(officeFileName({ contentType: 'application/postscript', originalName: 'logo.ai' }, 1, null, 'en')).toBe('Document 1.ai')
    expect(officeFileName({ contentType: 'application/pdf', originalName: 'jacket.brandb' }, 1, null, 'en')).toBe('Document 1.pdf')
    expect(officeFileName({ contentType: 'application/octet-stream', originalName: 'jacket.brandb' }, 1, null, 'en')).toBe('Document 1')
  })
})
