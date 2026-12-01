import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { idleEndAfterCall, PORTAL_IDLE_MS } from '../../../portal/shell/model'
import { chatKeyOf } from '../model'

/**
 * owr-s1-19 (web F; fix list F41, look r32) — "The chat info could not be read." for a just-made group, still after 4 × Try again in 80 s;
 * a fresh browser read it at once. The cause, found by reading (no browser): the chat info's reads (info, people, media) had the `chat`
 * prop OBJECT in their hook deps. The panel hands a fresh `{ recordType, recordId }` on every render (ChatPanel `chatKeyOf(shown.chat)`),
 * and the portal frame renders after EVERY answer once its idle clock slides (PortalShell `onCall` → `setIdleEnd`, from a minute after
 * the page's last slide). So each answer re-rendered the panel, which aborted and re-sent the three reads, whose answers re-rendered it
 * again: a storm that spent the person's 300 requests a minute (factory-api core/rate-limit.ts) in seconds — then 429 on the info read
 * ("could not be read"), Try again refused while the storm went on. Closing that browser stopped the storm; the minute window reset, so a
 * fresh browser read at once. Within a minute of a page load the clock does not move, so it happened in some tries only (2 of 6, 3 of 4).
 * The fix: the reads take the chat from a ref (as PeopleFaces and the MentionPicker already did); they run at mount, on Try again and on
 * the panel's refresh only. No DOM renderer in this app's tests (environment node): the hooks are pinned in the source, the chain's other
 * links as pure facts.
 */

const source = readFileSync(new URL('./containers.tsx', import.meta.url), 'utf8')
const infoContainer = source.slice(source.indexOf('function ChatInfoContainer('), source.indexOf('// ── a person\'s profile'))

describe('owr-s1-19 F41 — the chat info reads once per chat, not once per render', () => {
  it('the info, people and media reads take the chat from a ref; no hook of the file lists the chat object in its deps', () => {
    expect(infoContainer).toContain('const chatRef = useLatest(chat)')
    expect(infoContainer).toContain('.info(chatRef.current, signal)')
    expect(infoContainer).toContain('.people(chatRef.current, signal)')
    expect(infoContainer).toContain('.media(chatRef.current, { kind: tab }, control.signal)')
    expect(infoContainer).toContain('    [apiRef, chatRef, groupId],\n')
    expect(infoContainer).toContain('    [apiRef, chatRef],\n')
    expect(infoContainer).toContain('  }, [apiRef, chatRef, tab, tick, readThumbs])')
    // the first reads still run at mount, again on Try again (tick) and on the panel's refresh (useOnRefresh → tick)
    expect(infoContainer).toContain('  }, [readInfo, readPeople, tick])')
    expect(infoContainer).toContain('useOnRefresh(refresh, () => setTick((n) => n + 1))')
    // a deps list `[…, chat, …])` anywhere in the containers: the storm's door
    expect(source).not.toMatch(/\[[^\]\n]*\bchat\b[^\]\n]*\]\)/)
  })

  it('the chain it broke: the panel hands a NEW chat key object on every render (equal, never the same)', () => {
    const target = { type: 'ChatGroup', id: '00000000-0000-7000-8000-000000000001' }
    const one = chatKeyOf(target)
    const two = chatKeyOf(target)
    expect(one).toEqual(two)
    expect(one).not.toBe(two)
    const panel = readFileSync(new URL('../view/ChatPanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain("const chat = shown.kind === 'chat' || shown.kind === 'info' || shown.kind === 'find' ? chatKeyOf(shown.chat) : null")
  })

  it('the trigger is gone too: the portal frame\'s idle clock moves only by a whole minute, so answers do not redraw the frame', () => {
    const loaded = Date.parse('2026-12-01T09:00:00.000Z')
    const absoluteEnd = loaded + 12 * 3_600_000
    const slid = loaded + PORTAL_IDLE_MS
    // in the first minute: the clock stays (no render)
    expect(idleEndAfterCall(slid, loaded + 30_000, absoluteEnd)).toBe(slid)
    // owr-s1-19 (lead 2f): answers a millisecond apart keep the SAME number until a whole slide is due — no state change, no render
    const first = idleEndAfterCall(slid, loaded + 90_000, absoluteEnd)
    expect(first).toBe(slid)
    expect(idleEndAfterCall(first, loaded + 90_001, absoluteEnd)).toBe(slid)
    // a whole slide later it moves, once
    expect(idleEndAfterCall(slid, loaded + 120_000, absoluteEnd)).toBe(slid + 60_000)
    const shell = readFileSync(new URL('../../../portal/shell/PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('const onCall = useCallback((at: number) => setIdleEnd((current) => idleEndAfterCall(current, at, absoluteEnd)), [absoluteEnd])')
  })
})
