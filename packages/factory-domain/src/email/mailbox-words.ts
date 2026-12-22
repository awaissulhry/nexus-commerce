import type { Locale } from './rules'

/** The one mail "Connect and test" sends to the person who pressed it (it is no template of a company: nobody else ever gets it). */
export function testMailOf(locale: Locale, facts: { readonly factory: string; readonly address: string }): { readonly subject: string; readonly body: string } {
  return locale === 'it'
    ? {
        subject: `Prova: la posta di ${facts.factory} funziona`,
        body: `Questa è una email di prova dell'app Nexus Factory.\n\nLa tua casella è collegata. D'ora in poi inviti, link e documenti partono da ${facts.address}. Le risposte arrivano nella stessa casella.\n\nNon devi fare nulla.`,
      }
    : {
        subject: `Test: the mail of ${facts.factory} works`,
        body: `This is a test mail of the Nexus Factory app.\n\nYour mailbox is connected. From now on invitations, links and papers leave from ${facts.address}. Answers come to the same mailbox.\n\nYou do not have to do anything.`,
      }
}
