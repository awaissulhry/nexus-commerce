import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../i18n/messages'
import { cellFacesOf, fileActsOf, fileRefusalOf, fileSignOf, liveFiles, madeByWindow, renamedOf, FILES_PER_ORDER, type CellFile } from './model'

const file = (over: Partial<CellFile> & { id: string }): CellFile => ({ name: `${over.id}.pdf`, contentType: 'application/pdf', sizeBytes: 1000, status: 'AVAILABLE', ...over })
const ALL_DOOR = { rename: true, replace: true, remove: true, putBack: true }

describe('the files cell: small pictures and the count of the live files the reader may see', () => {
  it('pictures first, two at most; a removed file and one whose name the reader may not see are not counted', () => {
    const files = [file({ id: 'sheet' }), file({ id: 'logo', name: 'logo.png', contentType: 'image/png' }), file({ id: 'old', removed: true }), file({ id: 'measure', name: null }), file({ id: 'art', name: 'front.ai', contentType: 'application/postscript' })]
    const faces = cellFacesOf(files)
    expect(faces.count).toBe(3)
    expect(faces.shown.map((entry) => entry.id)).toEqual(['logo', 'sheet'])
    expect(faces.more).toBe(1)
    expect(liveFiles(files).map((entry) => entry.id)).toEqual(['sheet', 'logo', 'art'])
  })
  it('a file’s sign', () => {
    expect(fileSignOf({ name: 'size chart.xlsx', contentType: 'application/octet-stream' })).toBe('sheet')
    expect(fileSignOf({ name: 'scan', contentType: 'image/heic' })).toBe('picture')
    expect(fileSignOf({ name: 'logo.eps', contentType: '' })).toBe('art')
    expect(fileSignOf({ name: 'x.bin', contentType: '' })).toBe('other')
  })
})

describe('the buttons a file shows: each change ONLY where the server’s flag says yes (session 3)', () => {
  it('no canChange: no Rename, Replace or Remove — only View and Download where there is an address', () => {
    expect(fileActsOf(file({ id: 'a', url: '/f/a' }), ALL_DOOR)).toEqual(['view', 'download'])
    expect(fileActsOf(file({ id: 'a' }), ALL_DOOR)).toEqual([])
  })
  it('each flag alone', () => {
    expect(fileActsOf(file({ id: 'a', canChange: { rename: true } }), ALL_DOOR)).toEqual(['rename'])
    expect(fileActsOf(file({ id: 'a', canChange: { replace: true } }), ALL_DOOR)).toEqual(['replace'])
    expect(fileActsOf(file({ id: 'a', canChange: { remove: true } }), ALL_DOOR)).toEqual(['remove'])
    expect(fileActsOf(file({ id: 'a', canChange: { rename: false, replace: false, remove: false } }), ALL_DOOR)).toEqual([])
  })
  it('a flag with no route on this door shows nothing; a removed file offers Put back on the Remove flag', () => {
    expect(fileActsOf(file({ id: 'a', canChange: { rename: true, remove: true } }), { remove: true })).toEqual(['remove'])
    expect(fileActsOf(file({ id: 'a', removed: true, canChange: { remove: true, rename: true } }), ALL_DOOR)).toEqual(['putBack'])
    expect(fileActsOf(file({ id: 'a', removed: true, canChange: { remove: false } }), ALL_DOOR)).toEqual([])
  })
  it('a host that opens and saves files itself needs no address; a removed one is not opened or saved', () => {
    const own = { view: true, download: true, remove: true, putBack: true }
    const photo = { name: 'zip.jpg', contentType: 'image/jpeg', canChange: { remove: true } }
    expect(fileActsOf(file({ id: 'a', ...photo }), own)).toEqual(['view', 'download', 'remove'])
    expect(fileActsOf(file({ id: 'a', ...photo, removed: true }), own)).toEqual(['putBack'])
    expect(fileActsOf(file({ id: 'a', ...photo, status: 'CHECKING' }), own)).toEqual(['remove'])
  })
  it('a file still in the virus check opens nothing yet', () => {
    expect(fileActsOf(file({ id: 'a', status: 'PENDING', url: '/f/a', canChange: { remove: true } }), ALL_DOOR)).toEqual(['remove'])
  })
})

describe('honest words: what may go up', () => {
  const t = createTranslator('en', catalogueFor('en', 'files-cell', 'outside'))
  const words = (refusal: ReturnType<typeof fileRefusalOf>) => (refusal ? t(refusal.key, refusal.params) : null)
  it('pictures up to 15 MB, other files up to 25 MB, old .xls and .doc refused, 50 per order', () => {
    expect(fileRefusalOf({ name: 'photo.jpg', size: 15 * 1024 * 1024 }, 0)).toBeNull()
    expect(words(fileRefusalOf({ name: 'photo.jpg', size: 16 * 1024 * 1024 }, 0))).toBe('Not added: a picture may be 15 MB at most.')
    expect(fileRefusalOf({ name: 'tech pack.pdf', size: 20 * 1024 * 1024 }, 0)).toBeNull()
    expect(words(fileRefusalOf({ name: 'tech pack.pdf', size: 26 * 1024 * 1024 }, 0))).toBe('Not added: a file may be 25 MB at most.')
    expect(fileRefusalOf({ name: 'sizes.xls', size: 10 }, 0)?.key).toBe('refused.oldOffice')
    expect(fileRefusalOf({ name: 'page.html', size: 10 }, 0)?.key).toBe('refused.kind')
    expect(words(fileRefusalOf({ name: 'a.pdf', size: 10 }, FILES_PER_ORDER))).toBe('Not added: an order holds 50 files at most.')
  })
  it('the rules line in both languages', () => {
    expect(t('window.rules', { count: 50 })).toBe('Pictures up to 15 MB; PDF, Word and Excel, CSV, text and artwork up to 25 MB · 50 files per order')
    expect(createTranslator('it', catalogueFor('it', 'files-cell', 'outside'))('window.paste')).toBe('Trascinate qui i file, incollateli (⌘V) o sceglieteli.')
  })
  it('a rename keeps the ending', () => {
    expect(renamedOf('logo.pdf', 'Logo front')).toBe('Logo front.pdf')
    expect(renamedOf('logo.pdf', 'logo.pdf')).toBeNull()
    expect(renamedOf('logo.pdf', '  ')).toBeNull()
  })
})

describe('the big view lets go only of what the window made', () => {
  it('a host’s own blob: address (a draft’s preview) is never let go of; one read through onView is', () => {
    const made = new Set(['blob:made-here'])
    expect(madeByWindow(made, 'blob:of-the-draft')).toBe(false)
    expect(madeByWindow(made, 'https://files.example.com/a.webp')).toBe(false)
    expect(madeByWindow(made, null)).toBe(false)
    expect(madeByWindow(made, 'blob:made-here')).toBe(true)
  })
  it('the window revokes through that rule only, and what is left when it closes', () => {
    const view = readFileSync(new URL('./view/FilesWindow.tsx', import.meta.url), 'utf8')
    expect(view).not.toMatch(/startsWith\('blob:'\)/)
    expect(view).toContain('if (madeByWindow(made.current, big?.url))')
    expect(view).toContain('for (const url of made.current) URL.revokeObjectURL(url)')
    expect(view).toContain('open.current = true') // a second mount (strict mode) opens it again
  })
})
