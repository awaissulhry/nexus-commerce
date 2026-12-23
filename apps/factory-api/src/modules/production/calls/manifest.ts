import { defineManifest, PUBLIC, SIGNED_IN } from '../../../core/manifest'

/**
 * Help calls (B-W2b-35; MES-142 … MES-145, MES-147, MES-137; design floor.help SCR-172, production.calls SCR-142,
 * floor.supervisor "Calls", floor.display "Stations", production.settings "Help-call routing"). The station sends and
 * closes its own calls with floor.work (every floor role); responders answer with production.calls.answer (office, and the
 * floor's team leader, technician and inspector at their own site); the office reads with production.calls.view and keeps
 * the types with production.calls.manage. Handlers check each call, type, line and site with can() (`record`).
 */
export const manifest = defineManifest({
  'GET /production/calls/station': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  'POST /production/calls/station': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  'POST /production/calls/station/:callId/details': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  'POST /production/calls/station/:callId/solve': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/calls/station/:callId/cancel': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/calls/station/:callId/same': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  'POST /production/calls/station/:callId/again': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  // The open calls the person signed in here hears (./heard.ts): who may answer one, and a first aider the calls for a person hurt; the
  // handler gives everybody else an empty list.
  'GET /production/calls/for-me': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  // The alarm of a person's own phone (./phone-ring/phone.ts), and which phones of a site can ring (./phone-ring/phones-list.ts). The phone's own "I
  // showed it" has no session: the page is closed. The signed word of the push is its proof (./phone-ring/shown.ts).
  'GET /production/calls/phone': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/calls/phone/on': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/calls/phone/state': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /production/calls/phone/test': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /production/calls/phone/opened/:callId': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  'POST /production/calls/phone/shown': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  // A touched notice while its person is signed out by the idle minutes: the enrolled phone alone, only a call that rang on it (./phone-ring/come.ts).
  'GET /production/calls/phone/alone/:callId': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'POST /production/calls/phone/alone/:callId': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'GET /production/calls/phones': { audiences: ['office'], permission: 'production.calls.manage', scope: 'record' },
  'GET /production/calls/board': { audiences: ['office', 'floor'], permission: 'production.calls.view', scope: 'record', urgent: true },
  'POST /production/calls/:callId/seen': { audiences: ['office', 'floor'], permission: 'production.calls.answer', scope: 'record', urgent: true },
  'POST /production/calls/:callId/on-the-way': { audiences: ['office', 'floor'], permission: 'production.calls.answer', scope: 'record', urgent: true },
  // A person hurt where nobody is signed in: the enrolled device alone (its token, ./device-call.ts). Only this kind of call, of its own site.
  'POST /production/calls/device/hurt': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'GET /production/calls/device/hurt': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'POST /production/calls/device/hurt/place': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'POST /production/calls/device/hurt/mistake': { audiences: PUBLIC, permission: PUBLIC, scope: 'none', urgent: true },
  'POST /production/calls/:callId/here': { audiences: ['office', 'floor'], permission: 'production.calls.answer', scope: 'record', urgent: true },
  'POST /production/calls/:callId/not-coming': { audiences: ['office', 'floor'], permission: 'production.calls.answer', scope: 'record', urgent: true },
  'POST /production/calls/:callId/solve': { audiences: ['office', 'floor'], permission: 'production.calls.answer', scope: 'record' },
  'POST /production/calls/:callId/cancel': { audiences: ['office', 'floor'], permission: 'production.calls.answer', scope: 'record' },
  'POST /production/calls/:callId/outcome': { audiences: ['office'], permission: 'production.calls.answer', scope: 'record' },
  'GET /production/calls': { audiences: ['office'], permission: 'production.calls.view', scope: 'record', urgent: true },
  'GET /production/calls/counts': { audiences: ['office'], permission: 'production.calls.view', scope: 'record', urgent: true },
  'GET /production/calls/by-hour': { audiences: ['office'], permission: 'production.calls.view', scope: 'record' },
  'GET /production/calls/types': { audiences: ['office'], permission: 'production.calls.view', scope: 'record' },
  'POST /production/calls/types': { audiences: ['office'], permission: 'production.calls.manage', scope: 'record' },
  'PATCH /production/calls/types/:typeId': { audiences: ['office'], permission: 'production.calls.manage', scope: 'record' },
  'GET /production/calls/:callId': { audiences: ['office'], permission: 'production.calls.view', scope: 'record', urgent: true },
  // ── owb-fl3 (S5 server B; order workflow, pick C): problems and asks on a phone (./floor.ts). The window's tiles and a photo or
  // voice note on the caller's own open call are the floor's own work (floor.work, every floor role); a basket's calls are read
  // by the floor (floor.work at its site) and the office (production.calls.view, the brand wall): one route, both rights, so the
  // handler asks them (`SIGNED_IN`, as the departments' read).
  'GET /production/calls/station/types': { audiences: ['floor'], permission: 'floor.work', scope: 'site', urgent: true },
  'POST /production/calls/:callId/files': { audiences: ['floor'], permission: 'floor.work', scope: 'record', urgent: true },
  'POST /production/calls/:callId/files/:fileId/complete': { audiences: ['floor'], permission: 'floor.work', scope: 'record', urgent: true },
  'POST /production/calls/:callId/spot': { audiences: ['floor'], permission: 'floor.work', scope: 'record', urgent: true },
  'GET /production/baskets/:code/calls': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  // ── end owb-fl3 ──
  // owr-s5-7 step 2: the Design desk's "It is clear now" on the floor's "Design not clear" problem (./asks.ts; the designer holds the
  // answer right, as for the asks), the brand wall in the handler.
  'POST /production/calls/:callId/clear-now': { audiences: ['office'], permission: 'production.calls.answer', scope: 'record' },
})
