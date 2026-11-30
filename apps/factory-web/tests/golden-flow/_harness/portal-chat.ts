import type { Locator, Page } from '@playwright/test'
import { seen } from './flow'
import { startsWith, words } from './words'

const PORTAL = words('portal')
const RTP = words('record-thread-partner') // pt-w2 W2.4: the portal box's own words (the partner face's)

/**
 * owb-po-f4b (owb-po6.4 / f1d, lead decision, design § 5d): a portal order's page — and a draft order's own page — docks no conversation.
 * The band's Chat ("Chat", "Chat · 2 new") opens the top bar's Chat panel at the record, with the SAME thread (PortalThread, the partner
 * face) inside. The top bar's own Chat is outside the band. owr-s1-4 (moved): the panel is the ONE chat panel — a column beside the page
 * (`aside.fw-cp`, no DS Drawer), one chat in `.fw-cp-chat`.
 */
export const bandChatButton = (page: Page): Locator => page.locator('.fw-pband').getByRole('button', { name: startsWith(PORTAL('record.frame.messages')) })

/** The top bar's Chat panel. */
export const chatPanel = (page: Page): Locator => page.locator('aside.fw-cp.is-portal')

/**
 * Opens the record's conversation from the band's Chat and returns its thread once the box is ready. `keyboard`: the Chat is focused and
 * Enter pressed (no pointer, for a stage that proves the keyboard).
 */
export async function openBandChat(page: Page, how: 'click' | 'keyboard' = 'click'): Promise<Locator> {
  const button = await seen(bandChatButton(page), 60_000)
  if (how === 'keyboard') {
    await button.focus()
    await page.keyboard.press('Enter')
  } else await button.click()
  const thread = chatPanel(page).locator('.fw-cp-chat')
  await seen(thread.getByRole('textbox', { name: RTP('box'), exact: true }), 60_000)
  return thread
}
