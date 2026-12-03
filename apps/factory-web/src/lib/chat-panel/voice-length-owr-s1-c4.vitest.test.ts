import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { attachmentSchema } from '../../record-panels/api'
import { voiceLengthOf } from './search/model'

/**
 * owr-s1-c4 (finish audit CHAT row 8 + the walk's W5; prototype chat.js:56 "0:11", :90 hitRow, :165 the Voice tab "Voice message · 0:11"):
 * a voice note's kept length shows in the office's bubble (the web's attachment schema keeps `seconds` — before, it dropped it), in the
 * search hits and in the chat info's Voice tab.
 */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s1-c4: a voice note\'s length', () => {
  it('W5: the office read keeps the file\'s seconds (the bubble draws "0:11")', () => {
    const file = attachmentSchema.parse({ id: 'f1', kind: 'AUDIO', originalName: 'Voice.webm', contentType: 'audio/webm', sizeBytes: 28007, status: 'AVAILABLE', seconds: 11 })
    expect(file.seconds).toBe(11)
    expect(attachmentSchema.parse({ id: 'f2', kind: 'DOCUMENT', originalName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1, status: 'AVAILABLE' }).seconds).toBeUndefined()
  })
  it('row 8: "0:11" from the answer\'s file; none kept → nothing', () => {
    expect(voiceLengthOf({ id: 'f1', seconds: 11 })).toBe('0:11')
    expect(voiceLengthOf({ id: 'f1', seconds: 65 })).toBe('1:05')
    expect(voiceLengthOf({ id: 'f1' })).toBeNull()
    expect(voiceLengthOf(null)).toBeNull()
  })
  it('row 8: the search hit and the Voice tab say "Voice message · <length>"', () => {
    expect(source('./search/view/HitRow.tsx')).toMatch(/\{t\('search\.voiceMessage'\)\}\s*\{voiceLengthOf\(message\.file\) \? ` · \$\{voiceLengthOf\(message\.file\)\}` : null/)
    expect(source('./profile/view/MediaTabs.tsx')).toMatch(/\{t\('info\.voiceMessage'\)\}\s*\{voiceLengthOf\(item\.file\) \? ` · \$\{voiceLengthOf\(item\.file\)\}` : null/)
  })
})
