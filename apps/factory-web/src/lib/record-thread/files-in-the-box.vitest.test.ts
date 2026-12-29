import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { trayHeld, type DraftFile } from './attachments/model'
import { AttachmentTray } from './attachments/view/AttachmentTray'
import { ThreadMediaContext } from './card/use-thumbnails'
import { PartnerComposer } from './partner/view/PartnerComposer'
import { trayModeOf } from './composer/model'
import { RecordThread } from './RecordThread'
import { dockedThread } from './fixtures'
import { render, textOf } from './parts/testing'

/**
 * Photos and files stand in the box first, at every door: their look, words beside them, several of them, one taken off; then one Send. Nothing goes by
 * itself when an upload ends. A message to the customer shows its files to the customer when it goes: nobody is asked to share each one before.
 */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const file = (over: Partial<DraftFile> & { key: string }): DraftFile => ({ name: `${over.key}.jpg`, sizeBytes: 2_000, contentType: 'image/jpeg', source: 'device', phase: 'done', audience: 'OFFICE', ...over })
const tray = (files: readonly DraftFile[], mode?: 'note' | 'reply' | 'portal' | 'mail', locale: 'en' | 'it' = 'en') => render(createElement(AttachmentTray, { files, partyName: 'Seed Racing', ...(mode ? { mode } : {}), onRemove: () => undefined, onRetry: () => undefined }), locale)

describe('the pictures and files that wait for Send', () => {
  it('a picture by its look, each with ×; another file by name and size; no line says who sees them (the box is its reader)', () => {
    const html = tray([file({ key: 'one', preview: 'blob:one' }), file({ key: 'two', preview: 'blob:two' }), file({ key: 'sizes', name: 'sizes.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })])
    expect(html.match(/class="fw-rt-look"/g)).toHaveLength(2)
    expect(html).toContain('<img src="blob:one" alt="one.jpg"')
    expect(html).toContain('aria-label="2 pictures in this message"')
    expect(html).toContain('aria-label="Take one.jpg off"')
    expect(textOf(html)).toContain('sizes.xlsx')
    expect(textOf(html)).not.toContain('Office only')
    expect(tray([])).toBe('')
  })
  it('an upload shows its progress; one that failed says why, with Retry; a picture nobody can draw shows its name', () => {
    expect(tray([file({ key: 'a', preview: 'blob:a', phase: 'uploading', progress: 40 })])).toContain('fw-rt-look-bar')
    const failed = tray([file({ key: 'a', preview: 'blob:a', phase: 'failed', problem: { key: 'failed.store' } })])
    expect(failed).toContain('class="fw-rt-look is-failed"')
    expect(failed).toContain('aria-label="Retry · a.jpg"')
    expect(textOf(tray([file({ key: 'photo-from-a-phone' })]))).toContain('photo-from-a-phone.jpg')
  })
  it('a picture nobody can draw takes the room of its name; while its small picture is still read it keeps a picture’s place; many of them scroll in their own place, Send stays in sight', () => {
    expect(tray([file({ key: 'photo-from-a-phone' })])).toContain('class="fw-rt-look is-named"')
    const port = { thumbnails: () => new Promise<never>(() => undefined), link: async () => null }
    const reading = render(createElement(ThreadMediaContext.Provider, { value: port }, createElement(AttachmentTray, { files: [file({ key: 'kept', fileId: 'f-1' })], partyName: 'Seed Racing', onRemove: () => undefined, onRetry: () => undefined })))
    expect(reading).toContain('class="fw-rt-look"')
    expect(reading).toContain('<span class="nds-vh">kept.jpg</span>')
    const css = source('./attachments/attachments.css')
    expect(css).toMatch(/\.fw-rt-looks:has\(> \.is-named\) \{\s*flex-wrap: wrap;\s*max-height: 190px;\s*overflow-x: hidden;\s*overflow-y: auto;/)
  })
  it('refused and measurement files keep their words; an e-mail’s files stand as those of a message do (the send shows them to the customer)', () => {
    expect(textOf(tray([file({ key: 'x', phase: 'refused', problem: { key: 'refused.empty' } })]))).toContain('Not added')
    expect(tray([file({ key: 'x', sheet: true })])).not.toContain('fw-rt-look"')
    expect(textOf(tray([file({ key: 'x' })], 'mail'))).not.toContain('Office only')
    expect(trayModeOf('portal')).toBe('note')
    expect(trayModeOf('reply')).toBe('mail')
    expect([trayHeld([file({ key: 'x' })], 'mail'), trayHeld([file({ key: 'x', sizeBytes: 11 * 1024 * 1024 })], 'mail')]).toEqual([null, { key: 'held.mailLimit' }])
    expect(trayModeOf('note')).toBe('note')
  })
  it('the customer’s box: the same, in the customer’s own words; Send goes with files alone; no camera beside them', () => {
    const box = (files: readonly DraftFile[], locale: 'en' | 'it' = 'en') => render(createElement(PartnerComposer, { model: { value: '', busy: false, held: null, files }, actions: { onFiles: () => undefined, onVoice: () => undefined } }), locale)
    const html = box([file({ key: 'one', preview: 'blob:one' })])
    expect(html).toContain('<img src="blob:one"')
    expect(html).not.toContain('aria-label="Take a photo"')
    expect(html).not.toContain('Record a voice message') // Send stands there
    expect(html).toMatch(/fw-rt-cx-send"[^>]*>/)
    expect(html).not.toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
    expect(box([])).toContain('Record a voice message')
  })
})

/** Who may write to a customer but not show a file to them reads it before Send, never as a refusal after it; the office and the floor take the files as ever. */
describe('a person whose files stay the office’s', () => {
  const thread = (over: { files?: readonly DraftFile[]; mode?: 'note' | 'portal' | 'reply'; showsFiles?: boolean | 'OWN' }) => {
    const base = dockedThread().thread
    const context = { ...base.composer.context, portal: true, ...(over.showsFiles === false || over.showsFiles === 'OWN' ? { showsFiles: over.showsFiles } : {}) }
    const model = { ...base, composer: { ...base.composer, context, draft: { mode: over.mode ?? 'portal', body: '', forFloor: false } as const, files: over.files ?? [] } }
    return render(createElement(RecordThread, { model, actions: new Proxy({}, { get: () => () => undefined }) as never }))
  }
  it('no camera and no voice for the customer; for the office both stand', () => {
    const customer = thread({ showsFiles: false })
    expect(customer).not.toContain('aria-label="Take a photo"')
    expect(customer).not.toContain('Record a voice message')
    for (const html of [thread({ showsFiles: false, mode: 'note' }), thread({})]) {
      expect(html).toContain('aria-label="Take a photo"')
      expect(html).toContain('Record a voice message')
    }
  })
  it('a photo that stands in the box when the reader is the customer: Send waits, and says why; one the customer has already goes', () => {
    const held = thread({ showsFiles: false, files: [file({ key: 'one', preview: 'blob:one' })] })
    expect(textOf(held)).toContain('needs the right to share files: take them off, or write to “Office only”')
    expect(held).toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
    for (const html of [thread({ showsFiles: false, files: [file({ key: 'one', audience: 'PARTY' })] }), thread({ files: [file({ key: 'one' })] }), thread({ showsFiles: false, mode: 'note', files: [file({ key: 'one' })] })]) {
      expect(textOf(html)).not.toContain('needs the right to share files')
      expect(html).not.toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
    }
  })
  it('by e-mail the same: who may not show files reads it before Send; their own new photo is no “office only” file', () => {
    expect(textOf(thread({ showsFiles: false, mode: 'reply', files: [file({ key: 'one' })] }))).toContain('needs the right to share files')
    const own = textOf(thread({ showsFiles: 'OWN', mode: 'reply', files: [file({ key: 'one' })] }))
    expect(own).not.toMatch(/needs the right to (share|manage) files|is office only/)
    expect(textOf(thread({ showsFiles: 'OWN', mode: 'reply', files: [file({ key: 'one', name: 'Seed plan.pdf', source: 'record' })] }))).toContain('“Seed plan.pdf” is a file of this record.')
  })
  it('who may send only what they put in themselves: their photo and their voice go; another file of the record or a measurement sheet waits and says why', () => {
    const own = thread({ showsFiles: 'OWN' })
    expect(own).toContain('aria-label="Take a photo"')
    expect(own).toContain('Record a voice message')
    expect(thread({ showsFiles: 'OWN', files: [file({ key: 'one', preview: 'blob:one' })] })).not.toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
    for (const over of [{ source: 'record' }, { sheet: true }] as const) {
      const held = thread({ showsFiles: 'OWN', files: [file({ key: 'one', name: 'Seed plan.pdf', ...over })] })
      expect(textOf(held)).toContain('“Seed plan.pdf” is a file of this record.')
      expect(held).toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
      expect(thread({ showsFiles: 'OWN', mode: 'note', files: [file({ key: 'one', ...over })] })).not.toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
    }
    // The customer has it already: anybody may send it again.
    expect(thread({ showsFiles: 'OWN', files: [file({ key: 'one', source: 'record', audience: 'PARTY' })] })).not.toMatch(/fw-rt-cx-send"[^>]*aria-disabled="true"/)
  })
  it('the menu says it at its rows', () => {
    const menu = readFileSync(new URL('./attachments/view/AttachmentTray.tsx', import.meta.url), 'utf8')
    expect(menu).toContain("const why = stay && uploads ? t('clip.stay') : t('clip.noUpload')")
  })
})

describe('the wiring', () => {
  const hook = source('../../areas/_shared/record-thread/use-record-thread.ts')
  const portal = source('../../portal/shell/thread/PortalThread.tsx')
  it('nothing goes by itself: the "+", the camera, a drop and a paste put files into the box, at both doors', () => {
    for (const text of [hook, source('./RecordThread.tsx'), source('./composer/view/Composer.tsx'), source('./attachments/model.ts')]) expect(text).not.toMatch(/sendAtOnce|onFilesNow/)
    expect(source('./RecordThread.tsx')).toMatch(/<ClipMenu [^\n]*onFiles=\{takeFiles\}/)
    // A dropped mail opens its own window; every other file goes into the box.
    expect(source('./RecordThread.tsx')).toMatch(/const takeFiles = [\s\S]{0,220}if \(rest\.length > 0\) actions\.onFiles\(rest\)\n    if \(mail\) actions\.onTheirMail\?\.\(mail\)\n  \}/)
    expect(source('./composer/view/Composer.tsx')).toMatch(/<CameraButton canUpload onFiles=\{props\.onFiles\}/)
    expect(portal).toContain('onFiles={addFiles}')
    expect(portal).not.toMatch(/onFiles=\{\(files\) => void sendUploads/)
  })
  it('"Photos" opens the pictures of the phone (several); only the camera opens the camera', () => {
    const tray = source('./attachments/view/AttachmentTray.tsx')
    expect(tray).toContain('<input ref={camera} type="file" accept="image/*" multiple hidden')
    expect(tray.match(/^ +capture="environment"$/gm)).toHaveLength(1)
  })
  it('the customer’s files stay on their device until Send; then ONE message carries them, each uploaded once', () => {
    expect(portal).toContain('const attachments = await putUp(standing)')
    expect(portal).toContain('if (row.fileId || !blob) {')
    expect(portal).toContain('mentions, attachments })')
  })
})
