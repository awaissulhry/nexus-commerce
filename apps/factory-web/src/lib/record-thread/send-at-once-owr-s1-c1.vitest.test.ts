import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sendAtOnceStep } from './attachments/model'

/**
 * owr-s1-c1 (finish audit CHAT row 1; prototype chat.js:141 "Send a photo" · "Send a file (PDF, Excel)", core.js:602-605 chatPost): in
 * the office chat a file chosen with the paperclip's Document · Photos or the camera SENDS AT ONCE — no wait in the tray. The rule is
 * pure (sendAtOnceStep); the wiring is pinned in the source: the paperclip's two file rows and the camera take the at-once path, a
 * measurement sheet, a file from the record, a drop or a paste keep the tray, and an e-mail (Reply) never goes by itself.
 */

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const row = (key: string, phase: 'uploading' | 'done' | 'failed' | 'refused') => ({ key, phase })

describe('owr-s1-c1: the rule — when the files chosen to go at once may go', () => {
  it('nothing waits → none; one still uploading → wait', () => {
    expect(sendAtOnceStep([row('a', 'done')], new Set())).toBe('none')
    expect(sendAtOnceStep([row('a', 'done'), row('b', 'uploading')], new Set(['a', 'b']))).toBe('wait')
  })
  it('every one ended, one done → send (a failed one stays in the tray); none done → stop', () => {
    expect(sendAtOnceStep([row('a', 'done')], new Set(['a']))).toBe('send')
    expect(sendAtOnceStep([row('a', 'done'), row('b', 'failed')], new Set(['a', 'b']))).toBe('send')
    expect(sendAtOnceStep([row('a', 'failed')], new Set(['a']))).toBe('stop')
    expect(sendAtOnceStep([], new Set(['gone']))).toBe('stop') // taken out of the tray before it ended
  })
  it('a file already in the tray that was not chosen at once does not count', () => {
    expect(sendAtOnceStep([row('old', 'uploading'), row('a', 'done')], new Set(['a']))).toBe('send')
  })
})

describe('owr-s1-c1: the wiring', () => {
  const thread = source('./RecordThread.tsx')
  const composer = source('./composer/view/Composer.tsx')
  const hook = source('../../areas/_shared/record-thread/use-record-thread.ts')

  it("the paperclip's Document · Photos and the camera take the at-once path; the measurement sheet and the drop keep the tray", () => {
    expect(thread).toMatch(/<ClipMenu [^\n]*onFiles=\{actions\.onFilesNow \?\? actions\.onFiles\}[^\n]*onSheets=\{actions\.onSheets\}/)
    expect(thread).toMatch(/onFilesNow=\{composer\.canUpload \? \(actions\.onFilesNow \?\? actions\.onFiles\) : undefined/)
    expect(thread).toMatch(/onFiles=\{composer\.canUpload \? actions\.onFiles : undefined\}/) // the drop / paste: the tray
    expect(composer).toMatch(/<CameraButton canUpload onFiles=\{props\.onFilesNow \?\? props\.onFiles\}/)
    expect(hook).toMatch(/onFilesNow: \(files: File\[\]\) => addFiles\(files, false, true\)/)
  })

  it('never an e-mail, never a sheet; the same holds as the Send button before it goes', () => {
    expect(hook).toMatch(/if \(atOnce && !sheet && workRef\.current\.draft\.mode !== 'reply'\) sendAtOnce\.current\.add\(row\.key\)/)
    expect(hook).toMatch(/if \(step === 'stop' \|\| work\.draft\.mode === 'reply'\) return/)
    expect(hook).toMatch(/if \(heldReason\(roomDraft\(context, work\.draft\), context, \{ sending, hasFiles: true \}\) \|\| trayHeld\(work\.files, trayModeOf\(context, work\.draft\.mode\)\)\) return\s*\n\s*send\(\)/)
  })
})
