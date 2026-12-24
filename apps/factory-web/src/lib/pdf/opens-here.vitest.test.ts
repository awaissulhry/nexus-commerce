import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../api/client'
import { uploadArtwork } from '../../areas/sales/quotes/record/configurator/api'
import { draftPictureUpload, officeOrderPictureUpload } from '../record-picture/upload-ports'
import { AsksPassword, opensHere, refusePassword } from './opens-here'

// The app's own reader, as it runs without a browser.
const reader = vi.hoisted(() => ({ fails: false }))
vi.mock('./load-pdfjs', () => ({ loadPdfJs: () => (reader.fails ? Promise.reject(new TypeError('Failed to fetch dynamically imported module')) : import('pdfjs-dist/legacy/build/pdf.mjs')) }))

/** Real files of one empty page: free; locked against changes, which opens and prints; locked against printing; and one that asks for a password before it opens. */
const FREE = 'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgKHB5cGRmKQo+PgplbmRvYmoKMiAwIG9iago8PAovVHlwZSAvUGFnZXMKL0NvdW50IDEKL0tpZHMgWyA0IDAgUiBdCj4+CmVuZG9iagozIDAgb2JqCjw8Ci9UeXBlIC9DYXRhbG9nCi9QYWdlcyAyIDAgUgo+PgplbmRvYmoKNCAwIG9iago8PAovVHlwZSAvUGFnZQovUmVzb3VyY2VzIDw8Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgMTAwIDEwMCBdCi9QYXJlbnQgMiAwIFIKPj4KZW5kb2JqCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDU0IDAwMDAwIG4gCjAwMDAwMDAxMTMgMDAwMDAgbiAKMDAwMDAwMDE2MiAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDUKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKPj4Kc3RhcnR4cmVmCjI1NgolJUVPRgo='
const LOCKED = 'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDBiMmE4NTMyZWE+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAxMDAgMTAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFyZAovTyA8YjQzNmQxOGUyYzYwNDQxYTZkOGY2ZDQ2OTc5YzE2NDFmMzA1ZjkxYzAzMGZhYWVkZTMxMDBlNjZiNmRhZjNiYj4KL1UgPDc0ODI5NGNlZjZmMTJhNmQzYmEwZmE5MGMwMWU1Y2I1MjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA1OSAwMDAwMCBuIAowMDAwMDAwMTE4IDAwMDAwIG4gCjAwMDAwMDAxNjcgMDAwMDAgbiAKMDAwMDAwMDI2MSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDYKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKL0lEIFsgPDMwMzkzNTMzMzE2NjYzMzg2MTM3MzAzMTYzMzczMDYyMzc2MzM3MzIzMzMwMzAzNjM4MzUzNjMyMzYzODY0NjM+IDwzMDM5MzUzMzMxNjY2MzM4NjEzNzMwMzE2MzM3MzA2MjM3NjMzNzMyMzMzMDMwMzYzODM1MzYzMjM2Mzg2NDYzPiBdCi9FbmNyeXB0IDUgMCBSCj4+CnN0YXJ0eHJlZgo0NzYKJSVFT0YK'
const NO_PRINT = 'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGY3MjNhZWYzYTc+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAxMDAgMTAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NTI0MAovRmlsdGVyIC9TdGFuZGFyZAovTyA8YjQzNmQxOGUyYzYwNDQxYTZkOGY2ZDQ2OTc5YzE2NDFmMzA1ZjkxYzAzMGZhYWVkZTMxMDBlNjZiNmRhZjNiYj4KL1UgPDZkNTRmYjVhMGZkZjI1ZDI1YzU1ZDdlYzM0ODk2NzJjMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA1OSAwMDAwMCBuIAowMDAwMDAwMTE4IDAwMDAwIG4gCjAwMDAwMDAxNjcgMDAwMDAgbiAKMDAwMDAwMDI2MSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDYKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKL0lEIFsgPDMwMzkzNTMzMzE2NjYzMzg2MTM3MzAzMTYzMzczMDYyMzc2MzM3MzIzMzMwMzAzNjM4MzUzNjMyMzYzODY0NjM+IDwzMDM5MzUzMzMxNjY2MzM4NjEzNzMwMzE2MzM3MzA2MjM3NjMzNzMyMzMzMDMwMzYzODM1MzYzMjM2Mzg2NDYzPiBdCi9FbmNyeXB0IDUgMCBSCj4+CnN0YXJ0eHJlZgo0NzYKJSVFT0YK'
const PASSWORD = 'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGRmYjllNDI2MGI+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAxMDAgMTAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFyZAovTyA8ZWZlY2ZjYTIwNzYxZTZlNDQ3ZDE2ZDY1ZTIyNzczNDk5MzdkMDY1MGQyNmZiYTQzY2NhYTc3ZjBlYzA5YjVjZD4KL1UgPDYyZjQxODhhYzAxZDc2ZTNlNzJiNDA2MDJjMTI0ZjkxMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA1OSAwMDAwMCBuIAowMDAwMDAwMTE4IDAwMDAwIG4gCjAwMDAwMDAxNjcgMDAwMDAgbiAKMDAwMDAwMDI2MSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDYKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKL0lEIFsgPDMwMzkzNTMzMzE2NjYzMzg2MTM3MzAzMTYzMzczMDYyMzc2MzM3MzIzMzMwMzAzNjM4MzUzNjMyMzYzODY0NjM+IDwzMDM5MzUzMzMxNjY2MzM4NjEzNzMwMzE2MzM3MzA2MjM3NjMzNzMyMzMzMDMwMzYzODM1MzYzMjM2Mzg2NDYzPiBdCi9FbmNyeXB0IDUgMCBSCj4+CnN0YXJ0eHJlZgo0NzYKJSVFT0YK'
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
const file = (base64: string, name = 'seed-suit.pdf', type = 'application/pdf') => new File([bytesOf(base64)], name, { type })

describe('a PDF that asks for a password', () => {
  it('is told apart from one that is only locked, one that is locked against printing, one that is damaged, and from a page that could not look', async () => {
    expect(await opensHere(bytesOf(FREE))).toBe('YES')
    expect(await opensHere(bytesOf(LOCKED))).toBe('YES')
    expect(await opensHere(bytesOf(PASSWORD))).toBe('PASSWORD')
    expect(await opensHere(bytesOf(NO_PRINT))).toBe('NO_PRINT')
    expect(await opensHere(new TextEncoder().encode('no pdf'))).toBe('DAMAGED')
    // The reader itself did not load (an old tab after an update): nothing is said about a good file.
    reader.fails = true
    expect(await opensHere(bytesOf(FREE))).toBe('UNREAD')
    expect(await opensHere(bytesOf(PASSWORD))).toBe('UNREAD')
    reader.fails = false
  })
  it('goes nowhere: not as the picture of an order, not of a draft, not as the design of a line; nothing was sent', async () => {
    const post = vi.fn(async () => { throw new Error('sent') })
    const api = { post } as unknown as ApiClient
    const order = officeOrderPictureUpload(api, { orderId: 'o', companyId: null, partyId: null, share: false })
    const draft = draftPictureUpload({ announceFile: post } as never, 'r')
    const line = (one: File) => uploadArtwork(api, { kind: 'ORDER', orderId: 'o', lineId: 'l' }, one)
    for (const door of [order, draft, line]) await expect(door(file(PASSWORD))).rejects.toBeInstanceOf(AsksPassword)
    expect(post).not.toHaveBeenCalled()
    // One that opens goes on; a picture is not looked at.
    for (const one of [LOCKED, NO_PRINT]) for (const door of [order, draft, line]) await expect(door(file(one))).rejects.toThrow('sent')
    await expect(refusePassword(file(PASSWORD, 'seed.png', 'image/png'))).resolves.toBeUndefined()
    // Some computers give a PDF no type: its name says it.
    await expect(refusePassword(file(PASSWORD, 'SEED.PDF', ''))).rejects.toBeInstanceOf(AsksPassword)
  })
})
