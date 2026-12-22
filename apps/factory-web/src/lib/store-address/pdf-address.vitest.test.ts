import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isPdfAddress } from './address'
import { StoreImage } from './StoreImage'

/** The address of a PDF is never put in an `<img>`: its first page is drawn (in the browser), and a mark stands meanwhile. Made-up addresses. */

const local = (type: string) => `/api/local-files?token=${Buffer.from(JSON.stringify({ m: 'GET', k: 't/made-up/2026/one', x: Date.now() + 60_000, t: type, d: 'inline' })).toString('base64url')}.made-up`
const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '')
const r2 = (type: string) => `https://store.example.com/t/made-up/one?X-Amz-Date=${stamp}&X-Amz-Expires=60&X-Amz-Signature=made-up&response-content-type=${encodeURIComponent(type)}`

describe('a PDF by its address', () => {
  it('is known from the address itself, on both stores', () => {
    for (const address of [local, r2]) expect([isPdfAddress(address('application/pdf')), isPdfAddress(address('image/png'))]).toEqual([true, false])
    for (const other of ['https://example.com/a.pdf', 'data:image/png;base64,one', null]) expect(isPdfAddress(other)).toBe(false)
  })

  it('is not drawn as an image: the mark stands until its first page is drawn; a photo is drawn as it is', () => {
    const draw = (src: string) => renderToString(createElement(StoreImage, { src, alt: '', fallback: createElement('i', null, 'wait') }))
    expect(draw(local('application/pdf'))).toBe('<i>wait</i>')
    expect(draw(local('image/png'))).toContain('<img')
  })
})
