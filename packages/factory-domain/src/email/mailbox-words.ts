import type { EmailFailureCode } from './mailbox'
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

/** Why a mail did not go, for the task of who sent it: only what they can do something about; everything else is the mail service's word. */
const WHY: Partial<Record<EmailFailureCode, { readonly en: string; readonly it: string }>> = {
  ADDRESS_REFUSED: { en: 'The mail service did not take the address. Look for a wrong letter, put the contact right, then send it again.', it: 'Il servizio di posta non ha accettato l’indirizzo. Cerca una lettera sbagliata, correggi il contatto, poi mandala di nuovo.' },
  ADDRESS_CHANGED: { en: 'The person has another address now. Look at both, then send it to the new one.', it: 'La persona ora ha un altro indirizzo. Guarda tutti e due, poi mandala al nuovo.' },
  BLOCKED_ADDRESS: { en: 'No mail goes to this address: it is blocked. Let it go first, or reach them another way.', it: 'A questo indirizzo non parte posta: è bloccato. Prima riaprilo, o contattali in un altro modo.' },
  CONTACT_GONE: { en: 'This person is no contact of the customer any more. Write to somebody else.', it: 'Questa persona non è più un contatto del cliente. Scrivi a un’altra persona.' },
  OTHER_CUSTOMER: { en: 'This address belongs to another customer now, so nothing was sent.', it: 'Questo indirizzo ora è di un altro cliente, quindi non è partito nulla.' },
  NOT_DUE: { en: 'It was paid meanwhile, or less is due. Look at the invoices first.', it: 'Intanto è stato pagato, o si deve meno. Guarda prima le fatture.' },
  OLD_PAPER: { en: 'A newer version of the paper was made. Send that one from its own page.', it: 'È stata fatta una versione più nuova del documento. Manda quella dalla sua pagina.' },
  RECORD_OVER: { en: 'The order was cancelled meanwhile.', it: 'Intanto l’ordine è stato annullato.' },
  NOT_SURE: { en: 'No answer came: it may have arrived. Ask the person before you send it again.', it: 'Non è arrivata risposta: forse è arrivata. Chiedi alla persona prima di mandarla di nuovo.' },
  TOO_BIG: { en: 'The mail is too big. Send the files as a link.', it: 'L’email è troppo grande. Manda i file con un link.' },
  PHOTO_PLACE: { en: 'A photo or a film in it keeps where it was taken and cannot be cleaned. Attach a photo as a JPEG, then send the mail new.', it: 'Una foto o un video dice ancora dove è stato fatto e non si può ripulire. Allega la foto come JPEG, poi manda una nuova email.' },
  NO_MAILBOX: { en: 'No mail can go from this company yet. Give it by hand, or with WhatsApp.', it: 'Da questa società non parte ancora posta. Dallo a mano, o con WhatsApp.' },
  WAITED_TOO_LONG: { en: 'It waited three days. Look if it still says the right thing, then send it again.', it: 'Ha aspettato tre giorni. Guarda se dice ancora la cosa giusta, poi mandala di nuovo.' },
}

/** The task for who sent a mail that did not go, in their language (the task keeps its words as made). */
export function notSentTaskWords(locale: string | null | undefined, facts: { readonly code: EmailFailureCode | null; readonly subject: string; readonly record: string | null }): { readonly title: string; readonly description: string } {
  const language = (locale ?? '').toLowerCase().startsWith('en') ? 'en' : 'it'
  const why = (facts.code && WHY[facts.code]) ?? { en: 'The mail service did not take it. Send it again, or reach them another way.', it: 'Il servizio di posta non l’ha presa. Mandala di nuovo, o contattali in un altro modo.' }
  const where = facts.record ? ` (${facts.record})` : ''
  return { title: `${language === 'en' ? 'Mail did not go' : 'Email non partita'}: ${facts.subject.slice(0, 120)}${where}`.slice(0, 200), description: why[language] }
}
