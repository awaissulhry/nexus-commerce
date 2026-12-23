import { noteProgramLists } from '#word-lists'

/**
 * Says at the top of a file which word lists its functions read by themselves (`catalogueFor`, `messagesFor`, `CATALOGUE[…]`):
 *
 *   readsLists('change-log')
 *
 * The browser holds only the lists somebody names (word-lists.browser.ts). `WithMessages` names those a part draws with; what a function reads when a
 * button is pressed, or a hook of a part that comes later, nobody could name from outside. With this line the lists come together with the program, before
 * the page can be pressed (lists.tsx), and stay. word-lists.vitest.test.ts finds the file that forgets it. On the server it does nothing.
 */
export const readsLists = (...lists: readonly string[]): void => noteProgramLists(lists)
