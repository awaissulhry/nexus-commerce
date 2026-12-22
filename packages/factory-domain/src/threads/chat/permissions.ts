import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'
import { definePartnerPermissions } from '../../auth/partners/permissions'

/**
 * The chat's rights (owr- order workflow, the rest: plan.md § 1 group 2 "the WhatsApp-like chat" and group 1 "Delete a message for
 * everyone"; § 3 D1 (a), D2 (a); R25 (a) "as built"; S1's ask in LF2/shared-asks.md 2026-11-29 23:08). S1 builds the commands and
 * the reads (owr-s1-1 … owr-s1-3); these are only their rights. A group is a Thread with recordType 'ChatGroup' on a ChatGroup row
 * (the brand's: partyId), its people ChatGroupMember rows; a deleted message keeps its text (MessageErasure: a mark, never a
 * change of the message).
 *
 * The OFFICE's (area `threads`), checked with can() against the group's party (its company and the party):
 *   threads.groups.manage      every group of the customers the person reaches: start one, rename it, change its picture, add
 *                              or take out its people (from the customer's people and the factory people given to that
 *                              customer), delete it (a hide mark: the thread and its messages stay); and read every group
 *                              (D2 a). No template: the Owner holds it through every office permission (R25: "the owner, any
 *                              group").
 *   threads.groups.manageOwn   start a group with a customer's people; rename, change the picture of and add or take out the
 *                              people of a group the person started; never delete one (R25: "sales: rename its own group, no
 *                              bin"); read every group of the customers the person reaches (D2 a: "sales" sees the groups).
 *                              Given to Sales.
 *   threads.erased.read        read the old text of a message deleted for everyone (D1 a: "only you still read the old text";
 *                              both privacy notices say so). Every reading is written down, so it is `write` and read_only never
 *                              holds it (the production.bundles.who precedent). No template: the Owner role alone, through every
 *                              office permission.
 *
 * The PARTNER's (area `portal`, flagged `partner`: held only by partner roles), checked against the person's own party:
 *   portal.chatGroups.manage   start a group of your organisation (your people and the factory people given to your brand),
 *                              rename it, change its picture, add or take out its people, and delete a group you started while
 *                              the factory has not written in it yet (the server checks: R25, the prototype's mayDelTopic);
 *                              read every group of your organisation (D2 a: "the customer's buyer"). Given to the customer
 *                              Buyer; the customer Admin follows by itself.
 *   portal.chatGroups.start    owr-s1-c5 (finish audit CHAT row 10; the lead's YES 2026-12-03; P chat.js:112 "New group" for every
 *                              portal person, core.js:674 topicNew): start a group of your organisation with only you in it. No
 *                              pick list, no other person ("Who is in it?" stays portal.chatGroups.manage's), no rename, no picture,
 *                              no delete (P core.js:476 mayRename, :492 mayDelTopic). It reads NOTHING by itself: the person reads
 *                              only the groups they are in (the group wall's membership; PORTAL_GROUP_READERS never holds it), so a
 *                              holder never sees another group of its customer, nor one of another customer. Given to every customer
 *                              role (Buyer, Finance, Quality, Designer, Production, Viewer); the customer Admin follows by itself.
 *   portal.orderPeople.manage  add your own people, or factory people given to your brand, to one of your orders or order
 *                              requests, and take them out (OrderPortalPerson rows; an office person picked from the brand's
 *                              pool is written as the order's RecordFollower by the API, so the order wall keeps one source).
 *                              Given to the customer Buyer; the customer Admin follows by itself.
 *
 * Nothing here opens a chat its reader may not see: the order wall (#2209) and the brand wall stand in every read (S1's walls).
 */
export const THREADS_CHAT_DEFINITIONS = definePermissions('threads', {
  'groups.manage': {
    risk: 'write',
    description:
      "Start, rename, re-picture and delete any chat group of the customers you reach, add or take out its people, and read every one (a deleted group is hidden; its messages stay).",
  },
  'groups.manageOwn': {
    risk: 'write',
    description:
      'Start a chat group with a customer’s people; rename, re-picture and add or take out the people of a group you started (never delete one); read every group of the customers you reach; in a chat with the factory floor, show a waiting file to the customer or to the floor; open and stop the contact of a factory designer with a customer, and pass on what goes between them.',
  },
  'erased.read': {
    risk: 'write',
    description: 'Read the old text of a message that was deleted for everyone. Every reading is written down.',
  },
})

export const THREADS_GROUPS_MANAGE = 'threads.groups.manage' satisfies Permission
export const THREADS_GROUPS_MANAGE_OWN = 'threads.groups.manageOwn' satisfies Permission
export const THREADS_ERASED_READ = 'threads.erased.read' satisfies Permission

export const THREADS_CHAT_PERMISSIONS: readonly Permission[] = Object.freeze([THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN, THREADS_ERASED_READ])

/**
 * The office role templates (roles/templates addedFor). R25: Sales starts, renames and fills its own groups, no bin. The Owner
 * holds all three through every office permission; no other template holds threads.groups.manage or threads.erased.read.
 */
export const THREADS_CHAT_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  sales: [THREADS_GROUPS_MANAGE_OWN],
})

export const PORTAL_CHAT_DEFINITIONS = definePartnerPermissions('portal', {
  'chatGroups.manage': {
    risk: 'write',
    description:
      'Start a chat group of your organisation, rename it, change its picture, add or take out its people, and delete a group you started before the factory wrote in it; read every group of your organisation.',
  },
  'chatGroups.start': {
    risk: 'write',
    description: 'Start a chat group of your organisation with only you in it (a Buyer adds people); you read only the groups you are in.',
  },
  'orderPeople.manage': {
    risk: 'write',
    description: 'Add your own people, or the factory people given to your brand, to one of your orders or order requests, and take them out.',
  },
})

export const PORTAL_CHAT_GROUPS_MANAGE = 'portal.chatGroups.manage' satisfies Permission
export const PORTAL_CHAT_GROUPS_START = 'portal.chatGroups.start' satisfies Permission
export const PORTAL_ORDER_PEOPLE_MANAGE = 'portal.orderPeople.manage' satisfies Permission

export const PORTAL_CHAT_PERMISSIONS: readonly Permission[] = Object.freeze([PORTAL_CHAT_GROUPS_MANAGE, PORTAL_CHAT_GROUPS_START, PORTAL_ORDER_PEOPLE_MANAGE])

/** The customer roles that start a group of their own (owr-s1-c5: every customer role; the customer Admin follows by itself). */
export const PORTAL_GROUP_STARTERS: readonly string[] = Object.freeze(['customer-buyer', 'customer-finance', 'customer-quality', 'customer-designer', 'customer-production', 'customer-viewer'])

/**
 * The partner templates (template key → permissions; the customer Admin follows by itself). R25 + D11 line 6: the customer Buyer keeps
 * the groups and the order people; owr-s1-c5: every customer role starts a group of its own.
 */
export const PORTAL_CHAT_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze(
  Object.fromEntries(PORTAL_GROUP_STARTERS.map((key): [string, readonly Permission[]] => [key, key === 'customer-buyer' ? [PORTAL_CHAT_GROUPS_MANAGE, PORTAL_CHAT_GROUPS_START, PORTAL_ORDER_PEOPLE_MANAGE] : [PORTAL_CHAT_GROUPS_START]])),
)
