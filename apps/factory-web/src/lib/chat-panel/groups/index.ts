/**
 * New group: the form (the office's Customer select, the name + Start, "Who is in it?", the lock note). The panel draws it in the list's place
 * while `useChatNav().newGroup` is on; the list head's "New" turns it on. Never on the floor.
 */
export const GROUPS_BUILT = true

export { NewGroupForm, type NewGroupFormProps } from './containers'
export { NewGroupFormView, type NewGroupFormActions, type NewGroupFormModel } from './view/NewGroupForm'
export { CHAT_GROUPS_NS, mayMakeGroups, mayPickPeople, nameOk, startBody, startHeld, startRefusalKey, togglePick, type CustomerOption } from './model'
