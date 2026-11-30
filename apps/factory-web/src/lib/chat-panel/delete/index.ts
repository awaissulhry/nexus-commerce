/**
 * owr-s1-5 step 5.4 — the chat's delete windows (S1's; web B's group info opens `GroupDeleteWindow`, owr-s1-6): delete a message (for me /
 * for everyone), the owner's "What it said", delete a group; and the pure rules (who gets which button, the words).
 */
export { GroupDeleteWindow, type DeleteGroup } from './GroupDeleteWindow'
export { MessageDeleteWindow, type DeleteCard } from './MessageDeleteWindow'
export { WhatItSaidWindow } from './WhatItSaidWindow'
export { deleteRefusalKey, deleteScopeOf, doneKeyOf, DONE_WORDS_MS, excerptOf, groupRefusalKey, lineKeyOf, type DeleteFor, type DeleteScope } from './model'
