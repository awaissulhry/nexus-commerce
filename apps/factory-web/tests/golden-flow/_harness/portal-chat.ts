import type { Locator, Page, Response } from '@playwright/test'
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
 * Opens the record's conversation from the band's Chat and returns its thread once the box is ready — after the panel's people read, in
 * the role that read gives it (portalBox). `keyboard`: the Chat is focused and Enter pressed (no pointer, for a stage that proves the
 * keyboard).
 */
export async function openBandChat(page: Page, how: 'click' | 'keyboard' = 'click'): Promise<Locator> {
  const button = await seen(bandChatButton(page), 60_000)
  const read = page.waitForResponse(isPeopleRead, { timeout: 60_000 }) // every caller opens a fresh page: the panel's read comes after
  if (how === 'keyboard') {
    await button.focus()
    await page.keyboard.press('Enter')
  } else await button.click()
  const thread = chatPanel(page).locator('.fw-cp-chat')
  await seen(portalBox(thread, (await read).ok() ? 'mention' : 'plain'), 60_000)
  return thread
}

/** The panel's read of the chat's people (owr-s1-7b MentionPicker: `GET /portal/chat/threads/:recordType/:recordId/people`). */
const isPeopleRead = (response: Response): boolean =>
  response.request().method() === 'GET' && /\/portal\/chat\/threads\/[^/]+\/[^/]+\/people$/.test(new URL(response.url()).pathname)

/**
 * owr-s1-26: the partner face's box, by its name. owr-s1-7b (#2305): inside the ONE chat panel, once the chat's people read answers,
 * the box is the chat's @ box — an ARIA combobox (`mention`); before that answer, when the read gives nothing, and outside the panel (a
 * docked thread, a page) it is a plain textbox (`plain`). With no kind: either — for a box whose role is settled (openBandChat waits for
 * the read and then for its box, so typing never meets the swap from one to the other).
 */
export function portalBox(scope: Locator, kind?: 'mention' | 'plain'): Locator {
  const mention = scope.getByRole('combobox', { name: RTP('box'), exact: true })
  const plain = scope.getByRole('textbox', { name: RTP('box'), exact: true })
  return kind === 'mention' ? mention : kind === 'plain' ? plain : mention.or(plain)
}
