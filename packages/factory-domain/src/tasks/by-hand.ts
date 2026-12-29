/**
 * Something the app tells somebody outside by itself could not go: the words of the task that asks a person to tell them, in the person's language.
 * No amount in them: a task is read by who sees no prices.
 */
export const TELL_BY_HAND = ['RECEIPT_NO_ADDRESS', 'RECEIPT_NOT_SENT', 'SUPPLIER_NO_ADDRESS', 'SUPPLIER_NOT_SENT'] as const
export type TellByHand = (typeof TELL_BY_HAND)[number]

export function tellByHandWords(locale: string | null | undefined, what: TellByHand, facts: { readonly name: string; readonly about: string; readonly why?: string | null }): { readonly title: string; readonly description: string } {
  const english = (locale ?? '').toLowerCase().startsWith('en')
  const { name, about } = facts
  const why = facts.why ? ` (${facts.why.slice(0, 300)})` : ''
  const words = {
    RECEIPT_NO_ADDRESS: english
      ? { title: `Tell ${name} that their payment came`, description: `${name} paid ${about} online, and no receipt went to them: nobody of theirs has an e-mail address and may see prices. Add one at the customer: then the receipt goes by itself. Or tell them another way, and mark this done.` }
      : { title: `Di’ a ${name} che il pagamento è arrivato`, description: `${name} ha pagato ${about} online, e la ricevuta non è partita: nessuno di loro ha un indirizzo e-mail e può vedere i prezzi. Aggiungilo nella scheda del cliente: poi la ricevuta parte da sola. Oppure avvisali in un altro modo e segna questo come fatto.` },
    RECEIPT_NOT_SENT: english
      ? { title: `Tell ${name} that their payment came`, description: `${name} paid ${about} online, and the receipt could not be sent${why}. Tell them, and mark this done.` }
      : { title: `Di’ a ${name} che il pagamento è arrivato`, description: `${name} ha pagato ${about} online, e la ricevuta non si è potuta mandare${why}. Avvisali e segna questo come fatto.` },
    SUPPLIER_NO_ADDRESS: english
      ? { title: `Tell ${name} that we paid`, description: `We paid ${about}, and no mail told ${name}: nobody of theirs has an e-mail address for it. Add one at the supplier: then the mail goes by itself. Or tell them another way, and mark this done.` }
      : { title: `Di’ a ${name} che abbiamo pagato`, description: `Abbiamo pagato ${about}, e nessuna e-mail ha avvisato ${name}: nessuno di loro ha un indirizzo e-mail per questo. Aggiungilo nella scheda del fornitore: poi l’e-mail parte da sola. Oppure avvisali in un altro modo e segna questo come fatto.` },
    SUPPLIER_NOT_SENT: english
      ? { title: `Tell ${name} that we paid`, description: `We paid ${about}, and the mail to ${name} could not be sent${why}. Tell them, and mark this done.` }
      : { title: `Di’ a ${name} che abbiamo pagato`, description: `Abbiamo pagato ${about}, e l’e-mail a ${name} non si è potuta mandare${why}. Avvisali e segna questo come fatto.` },
  }[what]
  return { title: words.title.slice(0, 200), description: words.description }
}
