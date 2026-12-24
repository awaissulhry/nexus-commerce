import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../../lib/api/errors'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { refusedOf, type PrintRefusal } from './refused'
import { RefusalNote } from './view/RefusalNote'

const conflict = (message: string, issues: readonly { path: string; message: string; words?: { en: string; it: string } }[]) => new ApiError('conflict', 409, 'conflict', message, 'request-1', issues)
const read = (refusal: PrintRefusal, locale: 'en' | 'it') => textOf(render(createElement(RefusalNote, { refusal, onOpenFile: vi.fn() }), locale))

describe('why a press in a window of the print did not go through', () => {
  it('the server’s sentence in the reader’s language, and nothing about a shipment', () => {
    const words = { en: 'Something changed since this window opened.', it: 'Qualcosa è cambiato da quando si è aperta questa finestra.' }
    const refusal = refusedOf(conflict(words.en, [{ path: 'refusal/DRAWING_MOVED', message: words.en, words }]))
    expect(read(refusal, 'it')).toBe(words.it)
    expect(read(refusal, 'en')).toBe(words.en)
  })
  it('a state that does not fit: this app’s own words; open questions are named by the window itself, not once more in English', () => {
    const asked = refusedOf(conflict('Say yes to each open point.', [{ path: 'problem/NO_PAGE', message: 'No page …', words: { en: 'No page', it: 'Nessuna pagina' } }]))
    expect(read(asked, 'it')).toBe('Non è andato a buon fine. La finestra è stata riletta: guardate, poi premete di nuovo.')
    const closed = refusedOf(conflict('Order SO-1 is CLOSED.', []))
    expect(read(closed, 'en')).toContain('Order SO-1 is CLOSED.')
    for (const locale of ['en', 'it'] as const) for (const refusal of [asked, closed]) expect(read(refusal, locale)).not.toMatch(/shipment|spedizione/i)
  })
  it('no answer from the factory stays what it is; a file that does not open here has the button that opens it', () => {
    expect(read(refusedOf(new Error('x')), 'en')).toContain('nothing was changed')
    const file = { name: 'seed.pdf', bytes: new Uint8Array() }
    expect(read({ own: { key: 'start.drawing.shut.PASSWORD', params: { name: file.name } }, detail: null, file }, 'en')).toBe('Nothing was printed: seed.pdf asks for a password. Save it without a password and put it in again. Or open it, print it there, and tick “Start anyway”. Open the file')
    for (const why of ['NO_PRINT', 'PASSWORD', 'DAMAGED', 'UNREAD']) for (const [locale, words] of [['en', 'Nothing was printed'], ['it', 'Non è stato stampato niente']] as const) expect(read({ own: { key: `start.drawing.shut.${why}`, params: { name: file.name } }, detail: null }, locale), `${why} ${locale}`).toContain(words)
  })
})
