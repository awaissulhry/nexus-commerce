import { saidAlways } from '../../core/errors'
/**
 * The codes of a refused session change (B-W2b-404; PLT-064; path `sessions/<code>`); the web says its own words.
 */
export const SESSION_REFUSALS = Object.freeze({
  notFound: saidAlways('This session has ended already, or it is not yours.', 'Questa sessione è già finita, o non è tua.'),
  current: saidAlways('This is the browser you are using: sign out instead.', 'Questo è il browser che stai usando: esci invece da qui.'),
  self: saidAlways('Your own sessions are ended in My profile › Where I am signed in.', 'Le tue sessioni si chiudono in Il mio profilo › Dove ho fatto l’accesso.'),
})
export type SessionRefusal = keyof typeof SESSION_REFUSALS
