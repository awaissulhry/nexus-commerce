import { describe, expect, it } from 'vitest'
import { portalQuietArgs, QUIET_FILE_KEYS, QUIET_LINE_KEYS, quietFileOf } from './quiet-lines'

/** Session 6 (N22): the file a quiet line is about — what a reader's right is checked against. */
describe('quiet lines: the file a line is about', () => {
  const file = '0193c0de-0000-7000-8000-000000000001'

  it('a line about one file answers its id, with or without the name', () => {
    for (const eventKey of QUIET_FILE_KEYS) {
      expect(quietFileOf({ eventKey, eventArgs: { by: 'FACTORY', fileId: file, fileName: 'sheet.pdf' } }), eventKey).toEqual({ fileId: file })
      expect(quietFileOf({ eventKey, eventArgs: { by: 'FACTORY', fileId: file } }), eventKey).toEqual({ fileId: file })
    }
  })

  it('a line about a file that keeps no id says so (nothing to check it by)', () => {
    for (const eventArgs of [{ by: 'FACTORY', fileName: 'sheet.pdf' }, { by: 'FACTORY', fileId: 'not-an-id' }, { by: 'FACTORY', fileId: 7 }, null]) {
      expect(quietFileOf({ eventKey: 'quiet.fileShared', eventArgs })).toEqual({ fileId: null })
    }
    expect(quietFileOf({ eventKey: 'quiet.fileShared', eventArgs: { by: 'FACTORY', fileId: '' } })).toEqual({ fileId: null })
  })

  it('a picture taken off, another line and an ordinary message are about no file', () => {
    expect(quietFileOf({ eventKey: 'quiet.pictureSet', eventArgs: { by: 'CUSTOMER', fileId: '' } })).toBeNull()
    expect(quietFileOf({ eventKey: null, eventArgs: null })).toBeNull()
    const others = QUIET_LINE_KEYS.filter((key) => !(QUIET_FILE_KEYS as readonly string[]).includes(key))
    for (const eventKey of others) expect(quietFileOf({ eventKey, eventArgs: { by: 'FACTORY', fileId: file } }), eventKey).toBeNull()
  })

  it('every key whose words are about a file is in the list, but the ask for one', () => {
    expect(QUIET_LINE_KEYS.filter((key) => key.startsWith('quiet.file') && key !== 'quiet.fileAskedAgain').every((key) => (QUIET_FILE_KEYS as readonly string[]).includes(key))).toBe(true)
  })
})

describe('a file the factory renamed, as the portal reads the line', () => {
  it('says that it was renamed and neither name; a file the customer renamed itself says both; the office’s own line keeps them', () => {
    const args = { fileId: 'made-up', from: 'Seed Brand Beta jacket.jpg', to: 'Jacket.jpg' }
    expect(portalQuietArgs({ ...args, by: 'FACTORY' }, 'quiet.fileRenamed')).toEqual({ fileId: 'made-up', by: 'FACTORY' })
    expect(portalQuietArgs({ ...args, by: 'CUSTOMER' }, 'quiet.fileRenamed')).toEqual({ ...args, by: 'CUSTOMER' })
    expect(portalQuietArgs({ from: '2026-12-12', to: '2026-12-19', by: 'FACTORY' }, 'quiet.promiseSet')).toEqual({ from: '2026-12-12', to: '2026-12-19', by: 'FACTORY' })
    expect(portalQuietArgs({ ...args, by: 'FACTORY' })).toEqual({ ...args, by: 'FACTORY' })
  })
})
