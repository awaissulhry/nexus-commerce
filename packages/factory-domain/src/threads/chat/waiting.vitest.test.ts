import { afterEach, describe, expect, it } from 'vitest'
import { CHAT_SWITCHES, CHAT_UNDO_MS, CHAT_WAIT_MS, CHAT_WAIT_STATES, CHAT_WAIT_STUCK_MS, chatWaitProblemOf, mayUndoWait, undoLeftMs, waitIsDue, mayOwnFileGo, OWN_FILE_FOR_MS, contentIsHeld, type TwinFile } from './waiting'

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
  it('the same content lies in the factory: theirs, a customer’s, a priced paper or measures hold it back; our own people’s photo holds nothing', () => {
    const twin: TwinFile = { ...file, createdById: 'someone else', measures: false, byOffice: true, forAMessage: false, ordersPicture: false, walled: false, withThisCustomer: false }
    const held = (...twins: Partial<TwinFile>[]) => contentIsHeld(twins.map((over) => ({ ...twin, ...over })), 'me')
    expect(held()).toBe(false)
    expect(held({})).toBe(true) // a file of an order
    // A note first, one notice to several customers, the same photo put into the box twice.
    expect(held({ forAMessage: true, onAMessage: true })).toBe(false)
    expect(held({ forAMessage: true, onAMessage: true, walled: true }, { forAMessage: true, onAMessage: true, withThisCustomer: true })).toBe(false)
    expect(held({ createdById: 'me' })).toBe(false)
    // The customer has it from a question; the office's own first one does not matter then.
    expect(held({}, { withThisCustomer: true, sourceFileId: 'the first one' })).toBe(false)
    // Another customer's design that somebody puts into a note first is that customer's all the same.
    expect(held({ walled: true, category: 'ARTWORK' }, { forAMessage: true, onAMessage: true })).toBe(true)
    expect(held({ walled: true }, { withThisCustomer: true })).toBe(true)
    // What a customer, a mail or the floor sent, an order's picture, a filed paper: never our own people's photo.
    for (const over of [{ byOffice: false }, { ordersPicture: true }, { category: 'PROOF' }, { documentTypeCode: 'SEED' }, { sourceFileId: 'the first one' }]) expect(held({ forAMessage: true, onAMessage: true, ...over }), JSON.stringify(over)).toBe(true)
    // Prices and a body's measures: also when somebody at the customer may open the paper itself, the chat is read by everybody there.
    for (const over of [{ priced: true }, { measures: true }]) expect(held({ createdById: 'me', withThisCustomer: true, forAMessage: true, ...over }), JSON.stringify(over)).toBe(true)
  })
})
