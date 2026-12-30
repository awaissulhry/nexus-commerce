import { afterEach, describe, expect, it } from 'vitest'
import { CHAT_SWITCHES, CHAT_UNDO_MS, CHAT_WAIT_MS, CHAT_WAIT_STATES, CHAT_WAIT_STUCK_MS, chatWaitProblemOf, mayUndoWait, undoLeftMs, waitIsDue, mayOwnFileGo, OWN_FILE_FOR_MS, anothersContent, contentWord, type TwinFile } from './waiting'

/** Ten seconds before a message goes to the other side: when it goes, until when it is taken back, and what a refusal is called. */
describe('a message in its ten seconds', () => {
  const at = new Date('2026-12-22T10:00:00.000Z')
  const later = (ms: number) => new Date(at.getTime() + ms)
  it('is due when its time came; one taken up and never finished, after a minute; an ended one never', () => {
    const wait = (state: (typeof CHAT_WAIT_STATES)[number]) => ({ state, goesAt: later(CHAT_WAIT_MS), updatedAt: at })
    expect(waitIsDue(wait('WAITS'), later(CHAT_WAIT_MS - 1))).toBe(false)
    expect(waitIsDue(wait('WAITS'), later(CHAT_WAIT_MS))).toBe(true)
    expect(waitIsDue(wait('GOING'), later(CHAT_WAIT_STUCK_MS - 1))).toBe(false)
    expect(waitIsDue(wait('GOING'), later(CHAT_WAIT_STUCK_MS))).toBe(true)
    for (const state of ['SENT', 'UNDONE', 'FAILED'] as const) expect(waitIsDue(wait(state), later(1_000_000))).toBe(false)
  })
  it('Undo stands ten seconds; the server waits a little longer, so a press in the last second still finds it', () => {
    expect(CHAT_WAIT_MS).toBeGreaterThan(CHAT_UNDO_MS)
    expect(undoLeftMs(later(CHAT_WAIT_MS), at)).toBe(CHAT_UNDO_MS)
    expect(undoLeftMs(later(CHAT_WAIT_MS), later(CHAT_UNDO_MS - 1))).toBe(1)
    expect(undoLeftMs(later(CHAT_WAIT_MS), later(CHAT_UNDO_MS + 500))).toBe(0)
  })
  it('is taken back while it waits, and when it could not go; never when it is going or went', () => {
    expect(CHAT_WAIT_STATES.filter(mayUndoWait)).toEqual(['WAITS', 'FAILED'])
  })
  it('a refusal is said by its own word; a file’s by "files"; a right or a chat that is gone by "no right"; anything else is the rest', () => {
    expect(chatWaitProblemOf({ code: 'conflict', paths: ['refusal/CLOSED'] })).toBe('CLOSED')
    expect(chatWaitProblemOf({ code: 'conflict', paths: ['refusal/SOMETHING_NEW'] })).toBe('OTHER')
    expect(chatWaitProblemOf({ code: 'validation_failed', paths: ['body/attachments/0'] })).toBe('FILES')
    expect(chatWaitProblemOf({ code: 'not_found', paths: [] })).toBe('NO_RIGHT')
    expect(chatWaitProblemOf({ code: 'forbidden', paths: ['refusal/DESIGNER_ONLY_OFFICE'] })).toBe('NO_RIGHT')
  })
})

/** The file a person put into the box a moment ago: the one narrow thing they may send without the right to share every file, once the factory allows it. */
describe('the writer’s own new file', () => {
  const now = new Date('2026-12-22T10:00:00.000Z')
  const file = { createdById: 'me', createdAt: new Date(now.getTime() - 60_000), kind: 'PHOTO', category: null, documentTypeCode: null, priced: false, sourceFileId: null, seriesId: null, onAMessage: false }
  afterEach(() => void (CHAT_SWITCHES.writerSendsOwnFiles = true))
  it('goes; one place turns it off', () => {
    CHAT_SWITCHES.writerSendsOwnFiles = false
    expect(mayOwnFileGo(file, 'me', now)).toBe(false)
    CHAT_SWITCHES.writerSendsOwnFiles = true
    for (const kind of ['PHOTO', 'ATTACHMENT', 'DOCUMENT', 'AUDIO']) expect(mayOwnFileGo({ ...file, kind }, 'me', now), kind).toBe(true)
  })
  it('never another person’s, an old one, one with prices, a body’s measures or any filed paper, a copy, a version, or one that another message carries', () => {
    const never = [
      { createdById: 'someone else' },
      { createdById: null },
      { createdAt: new Date(now.getTime() - OWN_FILE_FOR_MS - 1) },
      { priced: true },
      { category: 'MEASUREMENTS' },
      { category: 'PROOF' },
      { documentTypeCode: 'SEED' },
      { kind: 'FISCAL_ARCHIVE' },
      { kind: 'CERTIFICATE' },
      { sourceFileId: 'the first one' },
      { seriesId: 'the first one' },
      { onAMessage: true },
    ]
    for (const over of never) expect(mayOwnFileGo({ ...file, ...over }, 'me', now), JSON.stringify(over)).toBe(false)
  })
  describe('the same content lies in the factory already', () => {
    const twin: TwinFile = { ...file, createdById: 'someone else', measures: false, walled: false, withThisCustomer: false, byOffice: true, forAMessage: false, ordersPicture: false, copyOfOurs: false, slipped: false }
    const word = (...twins: Partial<TwinFile>[]) => contentWord(twins.map((over) => ({ ...twin, ...over })), 'me')
    const onANote = { onAMessage: true, forAMessage: true }

    it('goes without a word: nothing alike, the same photo put into the box twice, one this customer has already', () => {
      expect(word()).toBe('GOES')
      expect(word({ createdById: 'me' })).toBe('GOES')
      expect(word({ createdById: 'me', ...onANote, withThisCustomer: true })).toBe('GOES')
      expect(word({}, { withThisCustomer: true, sourceFileId: 'the first one' })).toBe('GOES')
      // Dropped into another customer's box by mistake and taken out again: it was on no message.
      expect(word({ createdById: 'me', walled: true, slipped: true })).toBe('GOES')
      // Said once, it went: this customer has it now, whatever else is alike.
      expect(word({ ...onANote, walled: true }, { ...onANote, withThisCustomer: true })).toBe('GOES')
    })
    it('is asked about: a colleague’s file, one on an internal note, our own people’s photo in another customer’s chat', () => {
      for (const over of [{}, onANote, { createdById: 'me', ...onANote }, { ...onANote, walled: true }, { createdById: 'me', ...onANote, walled: true }, { createdById: 'me', walled: true }, { walled: true, copyOfOurs: true, sourceFileId: 'our colour card' }]) expect(word(over), JSON.stringify(over)).toBe('ASK')
    })
    it('stays: prices, a body’s measures, a filed paper, and whatever is another customer’s own', () => {
      for (const over of [{ priced: true }, { measures: true }]) expect(word({ createdById: 'me', withThisCustomer: true, ...over }), JSON.stringify(over)).toBe('STAYS')
      for (const over of [{ category: 'PROOF' }, { documentTypeCode: 'SEED' }]) expect(word(over), JSON.stringify(over)).toBe('STAYS')
      // From them, or on their record as their design, picture, paper or file — also when somebody put it into a note first, or when this customer has it.
      for (const over of [{ byOffice: false, onAMessage: true }, { category: 'ARTWORK' }, { ...onANote, ordersPicture: true }, { sourceFileId: 'the first one' }, {}]) {
        expect(word({ ...over, walled: true }, onANote), JSON.stringify(over)).toBe('STAYS')
        expect(word({ ...over, walled: true }, { withThisCustomer: true }), JSON.stringify(over)).toBe('STAYS')
        expect(anothersContent([{ ...twin, ...over, walled: true }], 'me'), JSON.stringify(over)).toBe('STAYS')
      }
    })
    it('at the other doors only another customer’s content counts: a colleague’s design or paper is everyday work there', () => {
      expect(anothersContent([twin, { ...twin, category: 'ARTWORK' }, { ...twin, priced: true }], 'me')).toBe('GOES')
      expect(anothersContent([{ ...twin, ...onANote, walled: true }], 'me')).toBe('ASK')
      // A mail put to the wrong customer and taken out again: asked once; one more that stands there still keeps it there.
      const wrong = { ...twin, createdById: null, onAMessage: true, walled: true, takenOut: true }
      expect(anothersContent([wrong], 'me')).toBe('ASK')
      expect(anothersContent([wrong, { ...wrong, takenOut: false }], 'me')).toBe('STAYS')
    })
  })
})
