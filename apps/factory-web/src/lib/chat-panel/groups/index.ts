// web B: owr-s1-6 — the groups slot, built (owr-s1-4's stub body replaced; cp/slots.ts re-exports GROUPS_BUILT, NewGroupButton,
// NewGroupForm). Props: web A's `ChatSlotProps` (cp/index.ts); the host's extras (`ChatPeopleHostProvider`, cp/profile/host.tsx).

/**
 * owr-s1-6 step 6.1 — New group (prototype chat.js `chatList`: the list head's "New group", the form under the head: the office's
 * Customer select, the name + Start, "Who is in it?", the lock note). The panel draws `NewGroupButton` in the list head while
 * `GROUPS_BUILT` is true, and `NewGroupForm` under the head while the button is pressed (`useChatNav().newGroup`). Never on the floor.
 */
export const GROUPS_BUILT = true

export { NewGroupButton, NewGroupForm, type NewGroupFormProps } from './containers'
export { NewGroupButtonView } from './view/NewGroupButton'
export { NewGroupFormView, type NewGroupFormActions, type NewGroupFormModel } from './view/NewGroupForm'
export { CHAT_GROUPS_NS, mayMakeGroups, mayPickPeople, nameOk, startBody, startHeld, startRefusalKey, togglePick, type CustomerOption } from './model'
