/** The words of the pages before a person is inside: sign in, second step, new password, invitation, choose a business, a closed page. English and Italian. Pure. */
import type { TeamLang } from './languages'

const EN = {
  nexus: 'Nexus Commerce', signedInAs: 'You are signed in as {mail}', other: 'Sign in as somebody else', otherFailed: 'You are still signed in: Nexus did not answer. Try again.', loading: 'One moment…', again: 'Try again',
  down: 'Nexus does not answer. Try again in a minute. Your words stay here.',
  in: {
    title: 'Sign in', sub: 'To your Nexus', mail: 'E-mail', pass: 'Password', show: 'Show password', keep: 'Stay signed in on this device', forgot: 'I forgot my password', way: ['Order', 'Pack', 'Send', 'Arrived'], busy: 'Signing in…',
    wrong: 'E-mail or password is not right.', left: '{n} tries are left.', left1: '1 try is left.', wait: 'Too many wrong tries. Wait {n}, then try again: until then also the right password does not open.', minute: '1 minute', minutes: '{n} minutes',
    network: 'Too many wrong tries from this place. Wait 15 minutes, then try again.', off: 'This sign-in is switched off. Ask an owner of your business.', page: 'This page was open for too long. Press again.', failed: 'You could not be signed in. Try again.', done: 'Your new password works now. Sign in with it.', needMail: 'Type your e-mail', needPass: 'Type your password',
  },
  code: {
    title: 'One more step', sub: 'Your app on the phone shows 6 numbers.', label: 'The 6 numbers', hint: 'They change every 30 seconds. You can paste them.', go: 'Go on', spare: 'My phone is not here: use a spare code', back: 'Back', wrong: 'These numbers are not right. Take the ones that the app shows now.', need: 'Type the 6 numbers',
    spareTitle: 'Use a spare code', spareSub: 'You got 10 of them when you set up the second step.', spareLabel: 'Spare code', spareHint: 'It looks like A1B2-C3D4. Each one works once.', spareWrong: 'This spare code is not right, or it was used already.', spareNeed: 'Type a spare code', phone: 'My phone is here: use the 6 numbers', checking: 'Checking the code…',
  },
  forgot: {
    title: 'New password', sub: 'Type your e-mail. We send you a link.', send: 'Send the link', sending: 'Sending…', sent: 'Look at your mail', sentS: 'If {mail} has a Nexus, a link is on the way.', good: 'The link is good for 1 hour.', spam: 'Not there after 2 minutes? Look in “spam”.', again: 'Send it again', againIn: 'You can send it again in {time}', back: 'Back to sign in',
  },
  reset: {
    title: 'Choose a new password', sub: 'For {mail}', long: '12 letters or more', hard: 'Hard to guess: four words that do not belong together are good', out: 'All your other devices are signed out', save: 'Save and sign in', saving: 'Saving…', weak: 'This password is easy to guess. Take a longer one, for example four words.', need: '12 letters or more',
    ended: 'This link has ended', endedS: 'A link is good for 1 hour, and only once.', fresh: 'Send me a new link', saved: 'Your new password works now', savedS: 'Sign in with it.',
  },
  invite: {
    title: '{who} invites you', titleNobody: 'You are invited', sub: 'to work with {shop}', subNexus: 'to work with Nexus', you: 'You will be: {role}', cannot: 'You cannot {list}', and: 'and', name: 'Your name', pass: 'Choose a password', join: 'Join {shop}', joining: 'One moment…', have: 'I have a Nexus already: sign in', until: 'This invitation is good until {day}.',
    can: { everything: 'Everything, also the team and the money', pack: 'Pack orders and print labels', stock: 'Count stock and take goods in', products: 'Change products and photos', listings: 'Put products on the channels', prices: 'Change prices', answer: 'Answer buyers', buy: 'Order from suppliers', marketing: 'Write content', money: 'See costs and profit', look: 'Look at products, orders and stock' },
    no: { change: 'change anything', money: 'see prices, costs and profit', settings: 'change the settings' },
    ended: 'This invitation has ended', endedS: 'Ask the person who invited you for a new one.', toSignIn: 'Go to sign in', haveS: 'You have a Nexus with {mail}. Sign in, and you join {shop}.', signIn: 'Sign in and join', otherS: 'This invitation is for {mail}. You are signed in as {me}.', switch: 'Sign out and go on as {mail}', needName: 'Type your name (2 letters or more)', weak: 'This password is easy to guess. Take a longer one, for example four words.', factor: 'Sign in with your second step first.', failed: 'You could not join. Try again.', slow: 'Too many tries. Wait 15 minutes, then try again.',
  },
  right: {
    title: 'You cannot open “{page}”', titlePlain: 'You cannot open this page', sub: 'Your role is {role}. This page needs the right “{right}”.', subPlain: 'This page needs a right that you do not have.', ask: 'Ask {who} for this right', askS: '{who} gets a message and can say yes with one press.', askMany: 'They get a message, and one of them can say yes with one press.', or: 'or', asked: '{who} knows it now. You get a mail when it works.', talk: 'Talk to an owner of your business about this page.', owner: 'an owner', go: 'Go to {page}', failed: 'Your question did not go out. Press again.', now: 'You have this right now. Open the page.', open: 'Open the page',
  },
  answer: {
    title: '{who} wants to open “{page}”', sub: 'In {shop}', role: 'Role now: {role}', gives: 'If you say yes, {who} can also', never: 'Costs, profit and changes stay closed.', yes: 'Yes, give this right', no: 'No', given: '{who} can open it now', givenS: 'They get a mail. You take it back in Settings › Team.', refused: 'You said no', refusedS: '{who} knows it.', answered: 'This question has its answer', answeredS: 'You see all rights in Settings › Team.', gone: 'This question is not there any more', goneS: 'The person is not in the team now, or somebody answered.', team: 'Open the team', failed: 'Your answer did not arrive. Press again.', onlyOwner: 'Only an owner can answer this',
  },
  missing: { title: 'This page is not here', sub: 'The address is not right, or the page has moved.', home: 'Go to Today', broken: 'This page stopped', brokenS: 'Your saved work is not touched.', number: 'Number for support: {n}' },
  choose: {
    title: 'Choose a business', sub: 'Each one has its own products, orders and team.', search: 'Look for a business', open: 'Open', current: 'Open now', make: 'New business', archived: 'Archived ones', active: 'Back to the active ones', more: 'More for {name}', accounts: 'Connected accounts', shared: 'Shared products', rename: 'Change the name', archive: 'Archive', restore: 'Bring it back', mine: 'My own settings',
    none: 'No business yet', noneS: 'One sign-in can hold several. Make the first one, then connect its shops.', noneFound: 'No business is called “{q}”.', noneArchived: 'No archived business.', noneMore: 'No more on this page.', before: 'Before', next: 'Next', page: 'Page {n}', failed: 'Your businesses did not load.', gone: 'You cannot open that business', goneS: 'Choose one that you can open.',
    factorAgain: 'Sign in again with your 6 numbers', factorAgainS: 'Your sign-in has a second step, but this time it was made without it. So every business stays closed.', factorAgainB: 'Sign in again', factorSet: 'Set up the second step', factorSetS: 'Your sign-in needs a second step before a business opens. It takes 2 minutes.', prepared: 'Several businesses are not switched on here', preparedS: 'Your own one is on Today.', today: 'Open Today', cancel: 'Back', saving: 'One moment…', failedSave: 'It was not saved. Try again.',
    renameT: 'Change the name of {name}', nameL: 'Name of the business', save: 'Save', makeT: 'New business', makeS: 'It starts empty: own products, own settings, own accounts.', nameH: 'The name of the business or of the brand.', country: 'Country', countryP: 'Choose a country', currency: 'Money of the reports', currencyP: 'Choose a currency', currencyH: 'Every channel keeps its own money.', zone: 'Time zone', makeB: 'Make it', ownerS: 'You are the owner. Next you connect the shops.',
    archiveT: 'Archive {name}', archiveS: 'Nobody can open it then, and nothing new starts. Everything stays, and an owner can bring it back. What is on its way to a channel may still finish.', restoreT: 'Bring {name} back', restoreS: 'Its people can open it again, and the planned work goes on. Old invitations and cancelled jobs stay off.', confirm: 'Type {name} to go on',
  },
  consent: { title: 'Connect {app} to Nexus', app: 'an app', sub: 'It works in one business, as you.', signIn: 'Sign in first', signInB: 'Sign in', checking: 'Looking at the question…', back: 'Go back to {app}', againB: 'Sign in again', connected: 'Connected. Back to {app}…', cancelled: 'Cancelled. Going back…', gone: 'This question is not good any more.', unread: 'This question could not be read.', factor: 'Sign in with your second step first.' },
}
export type TeamWords = typeof EN

export const TEAM: Record<TeamLang, TeamWords> = {
  en: EN,
  it: {
    nexus: 'Nexus Commerce', signedInAs: 'Sei collegato come {mail}', other: 'Accedi con un altro nome', otherFailed: 'Sei ancora collegato: Nexus non risponde. Riprova.', loading: 'Un momento…', again: 'Riprova',
    down: 'Nexus non risponde. Riprova tra un minuto. Le tue parole restano qui.',
    in: {
      title: 'Accedi', sub: 'Al tuo Nexus', mail: 'E-mail', pass: 'Password', show: 'Mostra la password', keep: 'Resta collegato su questo dispositivo', forgot: 'Ho dimenticato la password', way: ['Ordine', 'Pacco', 'Invio', 'Arrivato'], busy: 'Un momento…',
      wrong: 'E-mail o password non corretta.', left: 'Restano {n} tentativi.', left1: 'Resta 1 tentativo.', wait: 'Troppi tentativi sbagliati. Aspetta {n}, poi riprova: fino ad allora non apre neanche la password giusta.', minute: '1 minuto', minutes: '{n} minuti',
      network: 'Troppi tentativi sbagliati da questo posto. Aspetta 15 minuti, poi riprova.', off: 'Questo accesso è spento. Chiedi a un titolare della tua azienda.', page: 'Questa pagina era aperta da troppo tempo. Premi ancora.', failed: 'Non è stato possibile entrare. Riprova.', done: 'La nuova password funziona. Usala per accedere.', needMail: 'Scrivi la tua e-mail', needPass: 'Scrivi la tua password',
    },
    code: {
      title: 'Ancora un passo', sub: 'La tua app sul telefono mostra 6 numeri.', label: 'I 6 numeri', hint: 'Cambiano ogni 30 secondi. Puoi incollarli.', go: 'Avanti', spare: 'Non ho il telefono: uso un codice di riserva', back: 'Indietro', wrong: 'Questi numeri non sono giusti. Prendi quelli che l’app mostra adesso.', need: 'Scrivi i 6 numeri',
      spareTitle: 'Usa un codice di riserva', spareSub: 'Ne hai ricevuti 10 quando hai attivato il secondo passo.', spareLabel: 'Codice di riserva', spareHint: 'È fatto così: A1B2-C3D4. Ognuno funziona una volta.', spareWrong: 'Questo codice non è giusto, o è già stato usato.', spareNeed: 'Scrivi un codice di riserva', phone: 'Ho il telefono: uso i 6 numeri', checking: 'Controllo il codice…',
    },
    forgot: {
      title: 'Nuova password', sub: 'Scrivi la tua e-mail. Ti mandiamo un link.', send: 'Manda il link', sending: 'Invio…', sent: 'Guarda la tua posta', sentS: 'Se {mail} ha un Nexus, il link sta arrivando.', good: 'Il link vale 1 ora.', spam: 'Non c’è dopo 2 minuti? Guarda nello “spam”.', again: 'Mandalo ancora', againIn: 'Puoi mandarlo ancora tra {time}', back: 'Torna all’accesso',
    },
    reset: {
      title: 'Scegli una nuova password', sub: 'Per {mail}', long: '12 lettere o più', hard: 'Difficile da indovinare: quattro parole che non c’entrano tra loro vanno bene', out: 'Tutti gli altri tuoi dispositivi escono', save: 'Salva ed entra', saving: 'Salvo…', weak: 'Questa password è facile da indovinare. Prendine una più lunga, per esempio quattro parole.', need: '12 lettere o più',
      ended: 'Questo link è finito', endedS: 'Un link vale 1 ora, e una volta sola.', fresh: 'Mandami un nuovo link', saved: 'La nuova password funziona', savedS: 'Usala per accedere.',
    },
    invite: {
      title: '{who} ti invita', titleNobody: 'Sei invitato', sub: 'a lavorare con {shop}', subNexus: 'a lavorare con Nexus', you: 'Sarai: {role}', cannot: 'Non puoi {list}', and: 'e', name: 'Il tuo nome', pass: 'Scegli una password', join: 'Entra in {shop}', joining: 'Un momento…', have: 'Ho già un Nexus: accedi', until: 'Questo invito vale fino a {day}.',
      can: { everything: 'Tutto, anche la squadra e i soldi', pack: 'Preparare ordini e stampare etichette', stock: 'Contare e ricevere la merce', products: 'Cambiare prodotti e foto', listings: 'Mettere i prodotti sui canali', prices: 'Cambiare i prezzi', answer: 'Rispondere a chi compra', buy: 'Ordinare dai fornitori', marketing: 'Scrivere contenuti', money: 'Vedere costi e guadagno', look: 'Guardare prodotti, ordini e magazzino' },
      no: { change: 'cambiare niente', money: 'vedere prezzi, costi e guadagno', settings: 'cambiare le impostazioni' },
      ended: 'Questo invito è finito', endedS: 'Chiedine uno nuovo a chi ti ha invitato.', toSignIn: 'Vai all’accesso', haveS: 'Hai già un Nexus con {mail}. Accedi, ed entri in {shop}.', signIn: 'Accedi ed entra', otherS: 'Questo invito è per {mail}. Sei collegato come {me}.', switch: 'Esci e continua come {mail}', needName: 'Scrivi il tuo nome (2 lettere o più)', weak: 'Questa password è facile da indovinare. Prendine una più lunga, per esempio quattro parole.', factor: 'Prima accedi con il secondo passo.', failed: 'Non è stato possibile entrare. Riprova.', slow: 'Troppi tentativi. Aspetta 15 minuti, poi riprova.',
    },
    right: {
      title: 'Non puoi aprire “{page}”', titlePlain: 'Non puoi aprire questa pagina', sub: 'Il tuo ruolo è {role}. Questa pagina vuole il diritto “{right}”.', subPlain: 'Questa pagina vuole un diritto che non hai.', ask: 'Chiedi questo diritto a {who}', askS: '{who} riceve un messaggio e può dire sì con un tocco.', askMany: 'Ricevono un messaggio, e uno di loro può dire sì con un tocco.', or: 'o', asked: '{who} lo sa. Ricevi una mail quando funziona.', talk: 'Parla di questa pagina con un titolare della tua azienda.', owner: 'un titolare', go: 'Vai a {page}', failed: 'La tua domanda non è partita. Premi ancora.', now: 'Ora hai questo diritto. Apri la pagina.', open: 'Apri la pagina',
    },
    answer: {
      title: '{who} vuole aprire “{page}”', sub: 'In {shop}', role: 'Ruolo ora: {role}', gives: 'Se dici sì, {who} può anche', never: 'Costi, guadagno e modifiche restano chiusi.', yes: 'Sì, dai questo diritto', no: 'No', given: 'Ora {who} può aprirla', givenS: 'Riceve una mail. Lo togli in Impostazioni › Squadra.', refused: 'Hai detto no', refusedS: '{who} lo sa.', answered: 'Questa domanda ha già una risposta', answeredS: 'Vedi tutti i diritti in Impostazioni › Squadra.', gone: 'Questa domanda non c’è più', goneS: 'La persona non è più nella squadra, o qualcuno ha risposto.', team: 'Apri la squadra', failed: 'La tua risposta non è arrivata. Premi ancora.', onlyOwner: 'Solo un titolare può rispondere',
    },
    missing: { title: 'Questa pagina non c’è', sub: 'L’indirizzo non è giusto, o la pagina si è spostata.', home: 'Vai a Oggi', broken: 'Questa pagina si è fermata', brokenS: 'Il tuo lavoro salvato non è toccato.', number: 'Numero per l’assistenza: {n}' },
    choose: {
      title: 'Scegli un’azienda', sub: 'Ognuna ha i suoi prodotti, ordini e squadra.', search: 'Cerca un’azienda', open: 'Apri', current: 'Aperta ora', make: 'Nuova azienda', archived: 'Quelle archiviate', active: 'Torna a quelle attive', more: 'Altro per {name}', accounts: 'Account collegati', shared: 'Prodotti condivisi', rename: 'Cambia il nome', archive: 'Archivia', restore: 'Riportala qui', mine: 'Le mie impostazioni',
      none: 'Ancora nessuna azienda', noneS: 'Un accesso può averne diverse. Crea la prima, poi collega i suoi negozi.', noneFound: 'Nessuna azienda si chiama “{q}”.', noneArchived: 'Nessuna azienda archiviata.', noneMore: 'Niente altro in questa pagina.', before: 'Prima', next: 'Dopo', page: 'Pagina {n}', failed: 'Le tue aziende non si sono caricate.', gone: 'Non puoi aprire quell’azienda', goneS: 'Scegline una che puoi aprire.',
      factorAgain: 'Accedi di nuovo con i tuoi 6 numeri', factorAgainS: 'Il tuo accesso ha un secondo passo, ma questa volta è stato fatto senza. Per questo ogni azienda resta chiusa.', factorAgainB: 'Accedi di nuovo', factorSet: 'Attiva il secondo passo', factorSetS: 'Il tuo accesso vuole un secondo passo prima di aprire un’azienda. Bastano 2 minuti.', prepared: 'Qui non sono attive più aziende', preparedS: 'La tua è su Oggi.', today: 'Apri Oggi', cancel: 'Indietro', saving: 'Un momento…', failedSave: 'Non è stato salvato. Riprova.',
      renameT: 'Cambia il nome di {name}', nameL: 'Nome dell’azienda', save: 'Salva', makeT: 'Nuova azienda', makeS: 'Parte vuota: suoi prodotti, sue impostazioni, suoi account.', nameH: 'Il nome dell’azienda o del marchio.', country: 'Paese', countryP: 'Scegli un paese', currency: 'Valuta dei rapporti', currencyP: 'Scegli una valuta', currencyH: 'Ogni canale tiene la sua valuta.', zone: 'Fuso orario', makeB: 'Crea', ownerS: 'Il titolare sei tu. Poi colleghi i negozi.',
      archiveT: 'Archivia {name}', archiveS: 'Poi nessuno la apre e niente di nuovo parte. Tutto resta, e un titolare può riportarla. Quello che è già in viaggio verso un canale può ancora finire.', restoreT: 'Riporta {name}', restoreS: 'Le sue persone la aprono di nuovo e il lavoro previsto riparte. Vecchi inviti e lavori annullati restano spenti.', confirm: 'Scrivi {name} per continuare',
    },
    consent: { title: 'Collega {app} a Nexus', app: 'un’app', sub: 'Lavora in una sola azienda, come te.', signIn: 'Prima accedi', signInB: 'Accedi', checking: 'Guardo la domanda…', back: 'Torna a {app}', againB: 'Accedi di nuovo', connected: 'Collegato. Torno a {app}…', cancelled: 'Annullato. Torno indietro…', gone: 'Questa domanda non vale più.', unread: 'Questa domanda non si può leggere.', factor: 'Prima accedi con il secondo passo.' },
  },
}
export { fill } from './buyerWords'
