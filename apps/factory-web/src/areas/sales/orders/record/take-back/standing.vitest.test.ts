import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { endMessage, messageStands } from './standing'

/** "RQ-1 is refused · Undo" must not stand beside "RQ-1 waits for our answer again". */
describe('the message of an act, when the act is taken back another way', () => {
  const message = () => ({ end: vi.fn() })
  it('ends its own message, once, and no other', () => {
    const [no, other, confirm] = [message(), message(), message()]
    messageStands('REFUSE', 'one', no)
    messageStands('REFUSE', 'two', other)
    messageStands('CONFIRM', 'one', confirm)
    endMessage('REFUSE', 'one')
    endMessage('REFUSE', 'one')
    expect(no.end).toHaveBeenCalledTimes(1)
    expect(other.end).not.toHaveBeenCalled()
    expect(confirm.end).not.toHaveBeenCalled()
  })
  it('the same act done again: the message before goes', () => {
    const [first, second] = [message(), message()]
    messageStands('PRINT', 'three', first)
    messageStands('PRINT', 'three', second)
    expect(first.end).toHaveBeenCalledTimes(1)
    expect(second.end).not.toHaveBeenCalled()
  })
  it('nothing stands: nothing happens', () => expect(() => endMessage('CANCEL', 'nobody')).not.toThrow())
  it('every way back ends it after the server took the act back', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    const refused = read('../../draft/RefusedBack.tsx')
    expect(refused.indexOf('await takeRefusalBack(')).toBeLessThan(refused.indexOf("endMessage('REFUSE', requestId)"))
    const back = read('./TakeBackWindow.tsx')
    expect(back.indexOf('await setPriority(')).toBeLessThan(back.indexOf('endMessage(act.kind, orderId)'))
    for (const file of [refused, back]) expect(file).toMatch(/import \{ endMessage \} from '.*\/standing'/)
    for (const [file, act] of [['./use-end-undo.ts', 'ended.kind'], ['../../draft/use-confirm-undo.ts', "'CONFIRM'"], ['../print/use-print-undo.ts', "'PRINT'"]] as const) expect(read(file)).toContain(`messageStands(${act},`)
  })
})
