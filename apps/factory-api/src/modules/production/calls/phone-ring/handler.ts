import { defineHandler, type EventHandler } from '../../../../platform/outbox/dispatch'
import { tendCaller } from './caller'
import { tendAlarm } from './engine'

/**
 * What happened to a call for help, on the phones that sleep: it rings when the call is sent, when everybody is called anew (../ring.ts) and when
 * nobody came in its minutes, and it is silent as soon as somebody answers (./engine.ts reads what is true now, whatever the event says). Its job goes before every other one that
 * waits: a person may be hurt.
 */
export function callRingHandler(): EventHandler {
  return defineHandler({
    name: 'production.ringPhones',
    events: ['help_call.raised', 'help_call.rung', 'help_call.escalated', 'help_call.answered', 'help_call.changed'],
    first: true,
    async handle(event, { caller, attempt, log }) {
      const payload = event.payload as { readonly callId: string; readonly change?: string }
      // Its own sign that the phones rang.
      if (payload.change === 'RANG') return
      await tendAlarm(caller, payload.callId, { attempt, ...(log ? { log } : {}) })
    },
  })
}

/**
 * The own phone of who called (./caller.ts): somebody arrived, or the call was closed, after it had rung because nobody came. That it rings is the clock's
 * (./again.ts); a job of its own, so neither holds up the other.
 */
export function callerRingHandler(): EventHandler {
  return defineHandler({
    name: 'production.ringCallerPhone',
    events: ['help_call.answered', 'help_call.changed'],
    async handle(event, { caller, log }) {
      const payload = event.payload as { readonly callId: string; readonly change?: string }
      if (payload.change === 'RANG') return
      await tendCaller(caller, payload.callId, log ? { log } : {})
    },
  })
}
