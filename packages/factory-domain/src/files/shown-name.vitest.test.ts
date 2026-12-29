import { describe, expect, it } from 'vitest'
import { CUSTOMER_NUMBER_KINDS } from '../sales/customer-numbers'
import { looksLikeFileName, makerFileName, makerNounOf, shownFileName, shownNounOf } from './shown-name'

describe('the name a customer reads of a file we put there', () => {
  const jpg = { kind: 'PHOTO', contentType: 'image/jpeg', originalName: 'Seed Brand B jacket.JPG' }
  const named = (file: { kind: string; contentType: string; originalName: string }, nth: number, place: Parameters<typeof shownFileName>[3], locale: string | null, design = false) => shownFileName(file, shownNounOf(file, design), nth, place, locale)
  it('says what it is, the how-manieth and of which of the customer’s own records; never the uploaded name', () => {
    expect(named(jpg, 1, { kind: 'ORDER', seq: 15 }, 'en')).toBe('Photo 1 of your order 15.jpg')
    expect(named(jpg, 2, { kind: 'ORDER', seq: 15 }, 'it')).toBe('Foto 2 del vostro ordine 15.jpg')
    expect(named(jpg, 2, { kind: 'ORDER', seq: 15, line: 3 }, 'en', true)).toBe('Design 2 of your order 15, line 3.jpg')
    expect(named({ kind: 'DOCUMENT', contentType: 'application/pdf', originalName: 'Seed Brand B.pdf' }, 1, { kind: 'REQUEST', seq: 3 }, 'it')).toBe('Documento 1 della vostra richiesta 3.pdf')
    expect(named({ kind: 'CERTIFICATE', contentType: 'application/pdf', originalName: 'x.pdf' }, 1, null, 'en')).toBe('Certificate 1.pdf')
    expect(named({ kind: 'AUDIO', contentType: 'audio/webm', originalName: 'voice' }, 4, null, 'en')).toBe('Voice message 4.webm')
    expect(named(jpg, 1, { kind: 'QUOTE', seq: null }, null)).toBe('Photo 1.jpg')
  })
  it('has words for every record that has a number of the customer’s own, in both languages', () => {
    for (const kind of CUSTOMER_NUMBER_KINDS) {
      expect(named(jpg, 1, { kind, seq: 7 }, 'en'), kind).toMatch(/^Photo 1 of your [a-z]+ 7\.jpg$/)
      expect(named(jpg, 1, { kind, seq: 7 }, 'it'), kind).toMatch(/^Foto 1 dell?[ao]?l? vostr[oa] [a-z]+ 7\.jpg$/)
    }
  })
  it('keeps the ending a program opens it by; an ending that is free text goes', () => {
    const doc = (contentType: string, originalName: string) => named({ kind: 'ATTACHMENT', contentType, originalName }, 1, null, 'en')
    expect(doc('application/postscript', 'logo.ai')).toBe('Document 1.ai')
    expect(doc('application/pdf', 'jacket.brandb')).toBe('Document 1.pdf')
    expect(doc('application/octet-stream', 'jacket.brandb')).toBe('Document 1')
  })
  it('to a maker: a customer’s file by our product code and which one it is; two drawings stay different', () => {
    const drawing = { kind: 'ATTACHMENT', contentType: 'application/pdf', originalName: 'Seed Brand B front.PDF' }
    expect(makerFileName(drawing, makerNounOf(drawing), 1, 'BX-204', 'en')).toBe('BX-204, drawing 1.pdf')
    expect(makerFileName(drawing, makerNounOf(drawing), 2, 'BX-204', 'it')).toBe('BX-204, disegno 2.pdf')
    expect(makerFileName(jpg, makerNounOf(jpg), 1, null, 'en')).toBe('Photo 1.jpg')
  })
  it('knows a file’s name from an amount, a sentence and a number', () => {
    for (const name of ['jacket.jpg', 'Front v3.PDF', 'logo.ai', 'a.b.mp3']) expect(looksLikeFileName(name), name).toBe(true)
    for (const text of ['12.50', 'Your order 15', 'The suits leave on Friday.', 'SO-2026-0001', '1.234.567']) expect(looksLikeFileName(text), text).toBe(false)
  })
})
