import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CHAT_BRIDGE_NS } from '../../../lib/chat-panel/bridge/model'

/** "Chat with the floor" stands in the head of an order from the first moment: on a phone the head took a line more when its words came later. */
describe('the button "Chat with the floor"', () => {
  it('its words come with the page, as those of the people button beside it', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(source('./FloorChatDoor.tsx')).toContain(`readsLists('${CHAT_BRIDGE_NS}')`)
    expect(source('../record-frame/BandPeopleFaces.tsx')).toContain("readsLists('chat-profile', 'chat-panel', 'order-life')")
  })
})
