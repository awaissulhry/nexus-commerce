/** The words of the consent page: what an app may do in Nexus, said exactly, in English and Italian. Pure. */
import type { TeamLang } from '../../_outside/languages'

const EN = {
  title: 'Connect {app} to Nexus',
  sub: '{app} will work in one business as you. It can read what you can see. If you allow it, it can also ask for changes, and nothing changes until someone with permission approves it in Nexus.',
  subRun: '{app} will work in one business as you. It can read what you can see. If you allow it, it can also ask for changes, and nothing changes until someone with permission approves it in Nexus — unless you also let it run the changes your business set to run by rule.',
  returns: 'Returns to', loopback: 'This sends you back to a program on this computer. Continue only if you started {app} here yourself.',
  factorFirst: 'Turn on two-factor authentication before you connect {app}.', factorB: 'Turn on two-factor authentication', cancel: 'Cancel',
  noneLocked: 'You cannot connect {app} to the business this connection is for: you are not a member, it is not open to {app} yet, or your role there lacks the permission to use the assistant (ai.run).',
  none: 'You cannot connect {app} to any of your businesses. It needs the permission to use the assistant (ai.run).',
  business: 'Business', lockedHint: 'This connection is for {shop} only: {app} sees and changes nothing else. To use another business, add it in {app} with that business’s own Nexus address.', oneHint: '{app} sees only this business. Connect it again to use another one.', needs: '{shop} — needs ai.run',
  may: '{app} may', read: 'Read the products, orders, stock, listings and reports you can see', write: 'Ask for changes — each one waits for approval in Nexus by someone with permission', run: 'Run the changes your business set to run by rule — only those, only inside their limits, and anyone with permission can stop each one in Nexus',
  code: 'Two-factor code', codeHint: 'The 6 numbers your app on the phone shows now.', connect: 'Connect', connecting: 'Connecting…', needCode: 'Type the 6 numbers', needBusiness: 'Choose a business', failed: '{app} could not be connected. Try again.',
}
export type ConsentWords = typeof EN
export const CONSENT: Record<TeamLang, ConsentWords> = {
  en: EN,
  it: {
    title: 'Collega {app} a Nexus',
    sub: '{app} lavora in una sola azienda, come te. Può leggere quello che vedi tu. Se lo permetti, può anche chiedere modifiche, e niente cambia finché qualcuno con il diritto non dice sì in Nexus.',
    subRun: '{app} lavora in una sola azienda, come te. Può leggere quello che vedi tu. Se lo permetti, può anche chiedere modifiche, e niente cambia finché qualcuno con il diritto non dice sì in Nexus — a meno che tu non gli lasci fare anche le modifiche che la tua azienda ha messo in automatico.',
    returns: 'Torna a', loopback: 'Questo ti riporta a un programma su questo computer. Continua solo se hai avviato tu {app} qui.',
    factorFirst: 'Attiva il secondo passo dell’accesso prima di collegare {app}.', factorB: 'Attiva il secondo passo', cancel: 'Annulla',
    noneLocked: 'Non puoi collegare {app} all’azienda di questo collegamento: non ne fai parte, non è ancora aperta a {app}, o il tuo ruolo lì non ha il diritto di usare l’assistente (ai.run).',
    none: 'Non puoi collegare {app} a nessuna delle tue aziende. Serve il diritto di usare l’assistente (ai.run).',
    business: 'Azienda', lockedHint: 'Questo collegamento è solo per {shop}: {app} non vede e non cambia altro. Per usare un’altra azienda, aggiungila in {app} con l’indirizzo Nexus di quell’azienda.', oneHint: '{app} vede solo questa azienda. Collegalo di nuovo per usarne un’altra.', needs: '{shop} — serve ai.run',
    may: '{app} può', read: 'Leggere i prodotti, gli ordini, il magazzino, le inserzioni e i rapporti che vedi tu', write: 'Chiedere modifiche — ognuna aspetta in Nexus il sì di qualcuno con il diritto', run: 'Fare le modifiche che la tua azienda ha messo in automatico — solo quelle, solo nei loro limiti, e chi ha il diritto può fermarle in Nexus',
    code: 'Codice del secondo passo', codeHint: 'I 6 numeri che la tua app sul telefono mostra adesso.', connect: 'Collega', connecting: 'Collego…', needCode: 'Scrivi i 6 numeri', needBusiness: 'Scegli un’azienda', failed: 'Non è stato possibile collegare {app}. Riprova.',
  },
}
