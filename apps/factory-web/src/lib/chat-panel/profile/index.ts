// web B: owr-s1-6 — the profile slot, built (owr-s1-4's stub body replaced; cp/slots.ts re-exports ChatInfo, PeopleFaces,
// PersonProfile, PROFILE_BUILT). Props: web A's `ChatSlotProps` (cp/index.ts); the host's extras: `ChatPeopleHostProvider` (./host.tsx,
// built by `chatPeopleHostOf`, ./host-of.ts). The band asks the panel for a chat's info through `askChatInfo` / `onChatInfoAsk` (./bus.ts).

/**
 * owr-s1-6 steps 6.2–6.4 — the chat's profile and the people (prototype chat.js `chatProfile`, `personProfile`, `peopleBtn`). `ChatInfo`
 * = the view `info` (the head's ONE button opens it); `PersonProfile` = the view `person` (a bubble's face or coloured name, a people
 * row); `PeopleFaces` = the band's People place (office `BandPeopleFaces`, the portal's order band). With `PROFILE_BUILT` true the head's
 * title block opens the info and a face opens the person.
 */
export const PROFILE_BUILT = true

export { ChatInfo, PeopleFaces, PersonProfile, type ChatInfoProps, type PeopleFacesProps, type PersonProfileProps } from './containers'
export { askChatInfo, onChatInfoAsk, onPeopleChanged, peopleChanged, type ChatInfoAsk } from './bus'
export { ChatPeopleHostContext, ChatPeopleHostProvider, NO_PEOPLE_HOST, useChatPeopleHost, type ChatPeopleHost, type GroupDeleteAsk } from './host'
export { chatPeopleHostOf, groupPhotoUploaderOf } from './host-of'
export { bandChatOf, CHAT_PROFILE_NS, faceTone, peopleByCustomerHref, PROFILE_NAMESPACES } from './model'
export { ChatInfoView, type ChatInfoActions, type ChatInfoModel } from './view/ChatInfo'
export { FaceTile, HeroPicture } from './view/FaceTile'
export { PeopleFacesView, type PeopleFacesModel } from './view/PeopleFaces'
export { PersonProfileView, type PersonProfileActions, type PersonProfileModel } from './view/PersonProfile'
