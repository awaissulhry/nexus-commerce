/**
 * The words of the pages a buyer opens from our mail, in five languages: the parcel, thank you, what went wrong, no more review
 * mails. `{…}` is filled in by the page. The reasons and wishes are also what the chat shows: the server holds the same words
 * (apps/api/src/services/outside/answer-words.ts), and a test holds the two together. Pure.
 */
import type { Lang } from './languages'

export const REASONS = ['SIZE', 'LATE', 'BROKEN', 'PHOTO', 'WRONG_ITEM', 'OTHER'] as const
export const WISHES = ['SIZE', 'MONEY', 'ANSWER', 'NOTHING'] as const
export type Reason = (typeof REASONS)[number]
export type Wish = (typeof WISHES)[number]

const EN = {
  ask: 'Any question?', write: 'Write to us', shop: 'the shop',
  linkOff: 'This link does not work any more', linkOffS: 'Open the newest mail from us, or write to us.', linkOffS0: 'Open the newest mail from the shop.',
  down: 'This page does not answer now', downS: 'Try again in a minute.', again: 'Try again',
  parcel: {
    today: 'It comes today', tomorrow: 'It comes tomorrow', way: 'It is on the way', comes: 'It comes: {day}', noDay: 'The carrier has not said a day yet.',
    soon: 'We are packing it', packed: 'It is packed', soonS: 'You see here when it leaves.',
    late: 'It comes later', newDay: 'New day: {day}, not {old}', newDayOnly: 'New day: {day}', lateNoDay: 'It should be here since {day}. The carrier has not said a new day yet.',
    here: 'It is here', hereS: 'Delivered on {day} at {time}', hereS0: 'The carrier says that it is delivered.',
    missed: 'The driver did not reach you', missedS: 'Pick a new day or a place at the carrier.', problem: 'There is a problem on the way', problemS: 'Write to us. We ask the carrier.',
    back: 'It goes back to us', backS: 'Write to us, and we find a way together.', cancelled: 'This parcel was cancelled', cancelledS: 'Write to us when you did not expect that.',
    lost: 'We cannot find this parcel', lostS: 'Look at the number in your mail, or write to us.', lostS0: 'Look at the number in your mail.', again: 'Type the number again', look: 'Look', type: 'Type the number first',
    from: 'left', fromNext: 'starts here', now: 'is here now', to: 'your town', steps: { order: 'We have your order', packed: 'Packed', left: 'Left our house', way: 'On the way', driver: 'With the driver', door: 'At your door' },
    carrier: 'Change day or place at {carrier}', carrierOnly: 'Open the page of the carrier', copy: 'Copy', copied: 'Copied', number: 'Parcel number', items: 'In this parcel', size: 'Size', path: 'The way of the parcel',
  },
  mails: {
    title: 'You get no more review mails', sub: 'We have noted it now. You do not need to do anything.', yes1: 'Mails about your order and your parcel', yes2: 'Answers when you write to us', no1: 'Questions for a review',
    undo: 'That was a mistake: send them again', all: 'For:', back: 'You get them again', backS: 'We ask you for a review after an order again.', failed: 'It did not work. Please press again.',
    offTitle: 'This link did not work', offS: 'Write to us, and we take you off the list.',
  },
  happy: {
    title: 'Thank you!', sub: 'We are happy that all is well with your order.', more: 'Do you want to tell others?', moreS: 'Good or bad: your own words help other buyers.', button: 'Write a review', later: 'You can close this page.', order: 'Your order',
    channel: '{channel} asks you for a review by itself. We send nothing more.', tell: 'Tell the shop: all is well', told: 'The shop knows it now. Thank you!',
  },
  unhappy: {
    title: 'We are sorry. What went wrong?', sub: 'Your answer goes to a person of {shop}, not to a machine.', words: 'Tell us more (you do not have to)', want: 'What would help you?',
    reasons: { SIZE: 'Wrong size', LATE: 'Came late', BROKEN: 'Broken', PHOTO: 'Not like the photo', WRONG_ITEM: 'Wrong item', OTHER: 'Something else' }, wishes: { SIZE: 'Another size', MONEY: 'Money back', ANSWER: 'An answer', NOTHING: 'Nothing, only tell you' },
    photo: 'Add a photo', photoOff: 'Take this photo away', photoMax: '{n} photos at most', photoBig: 'This photo is too big (10 MB at most).', photoKind: 'This file is not a photo.', send: 'Send', sending: 'Sending…', pick: 'Press first what went wrong',
    review: 'You can also write a public review:', reviewButton: 'Write a review', failed: 'It did not arrive. Your words stay here: press again.', done: 'Thank you. We have your answer.', doneS: 'We write to you as soon as we can, at the address of your order.', doneNothing: 'You do not need to do anything more.', more: 'Tell us one more thing',
  },
}
export type BuyerWords = typeof EN

export const BUYER: Record<Lang, BuyerWords> = {
  en: EN,
  it: {
    ask: 'Hai una domanda?', write: 'Scrivici', shop: 'il negozio',
    linkOff: 'Questo link non funziona più', linkOffS: 'Apri la nostra ultima mail, oppure scrivici.', linkOffS0: 'Apri l’ultima mail del negozio.',
    down: 'Questa pagina ora non risponde', downS: 'Riprova tra un minuto.', again: 'Riprova',
    parcel: {
      today: 'Arriva oggi', tomorrow: 'Arriva domani', way: 'È in viaggio', comes: 'Arrivo: {day}', noDay: 'Il corriere non ha ancora detto un giorno.',
      soon: 'Lo stiamo preparando', packed: 'È imballato', soonS: 'Qui vedi quando parte.',
      late: 'Arriva più tardi', newDay: 'Nuovo giorno: {day}, non {old}', newDayOnly: 'Nuovo giorno: {day}', lateNoDay: 'Doveva arrivare {day}. Il corriere non ha ancora detto un nuovo giorno.',
      here: 'È arrivato', hereS: 'Consegnato {day} alle {time}', hereS0: 'Il corriere dice che è consegnato.',
      missed: 'Il corriere non ti ha trovato', missedS: 'Scegli un nuovo giorno o un luogo dal corriere.', problem: 'C’è un problema in viaggio', problemS: 'Scrivici. Chiediamo noi al corriere.',
      back: 'Torna da noi', backS: 'Scrivici: troviamo insieme una soluzione.', cancelled: 'Questo pacco è stato annullato', cancelledS: 'Scrivici, se non te lo aspettavi.',
      lost: 'Non troviamo questo pacco', lostS: 'Controlla il numero nella tua mail, oppure scrivici.', lostS0: 'Controlla il numero nella tua mail.', again: 'Scrivi di nuovo il numero', look: 'Cerca', type: 'Prima scrivi il numero',
      from: 'partito', fromNext: 'parte da qui', now: 'ora è qui', to: 'la tua città', steps: { order: 'Abbiamo il tuo ordine', packed: 'Imballato', left: 'Partito da noi', way: 'In viaggio', driver: 'Con il corriere', door: 'Alla tua porta' },
      carrier: 'Cambia giorno o luogo su {carrier}', carrierOnly: 'Apri la pagina del corriere', copy: 'Copia', copied: 'Copiato', number: 'Numero del pacco', items: 'In questo pacco', size: 'Taglia', path: 'Il viaggio del pacco',
    },
    mails: {
      title: 'Non ricevi più richieste di recensione', sub: 'Lo abbiamo già segnato. Non devi fare altro.', yes1: 'Le mail sul tuo ordine e sul pacco', yes2: 'Le risposte quando ci scrivi', no1: 'Richieste di recensione',
      undo: 'È stato un errore: mandatemele ancora', all: 'Per:', back: 'Le ricevi di nuovo', backS: 'Dopo un ordine ti chiediamo di nuovo una recensione.', failed: 'Non ha funzionato. Premi ancora.',
      offTitle: 'Questo link non ha funzionato', offS: 'Scrivici, e ti togliamo dalla lista.',
    },
    happy: {
      title: 'Grazie!', sub: 'Siamo felici che il tuo ordine sia andato bene.', more: 'Vuoi dirlo ad altri?', moreS: 'Bene o male: le tue parole aiutano chi compra.', button: 'Scrivi una recensione', later: 'Puoi chiudere questa pagina.', order: 'Il tuo ordine',
      channel: '{channel} ti chiede la recensione da solo. Noi non mandiamo altro.', tell: 'Dillo al negozio: tutto bene', told: 'Ora il negozio lo sa. Grazie!',
    },
    unhappy: {
      title: 'Ci dispiace. Cosa è andato storto?', sub: 'La tua risposta va a una persona di {shop}, non a una macchina.', words: 'Raccontaci di più (se vuoi)', want: 'Cosa ti aiuta?',
      reasons: { SIZE: 'Taglia sbagliata', LATE: 'Arrivato tardi', BROKEN: 'Rotto', PHOTO: 'Diverso dalla foto', WRONG_ITEM: 'Articolo sbagliato', OTHER: 'Altro' }, wishes: { SIZE: 'Un’altra taglia', MONEY: 'I soldi indietro', ANSWER: 'Una risposta', NOTHING: 'Niente, solo dirvelo' },
      photo: 'Aggiungi una foto', photoOff: 'Togli questa foto', photoMax: 'Al massimo {n} foto', photoBig: 'Questa foto è troppo grande (al massimo 10 MB).', photoKind: 'Questo file non è una foto.', send: 'Invia', sending: 'Invio…', pick: 'Prima premi cosa è andato storto',
      review: 'Puoi anche scrivere una recensione pubblica:', reviewButton: 'Scrivi una recensione', failed: 'Non è arrivata. Le tue parole restano qui: premi ancora.', done: 'Grazie. Abbiamo la tua risposta.', doneS: 'Ti scriviamo appena possibile, all’indirizzo del tuo ordine.', doneNothing: 'Non devi fare altro.', more: 'Dicci ancora una cosa',
    },
  },
  de: {
    ask: 'Eine Frage?', write: 'Schreib uns', shop: 'dem Shop',
    linkOff: 'Dieser Link geht nicht mehr', linkOffS: 'Öffne unsere neueste Mail oder schreib uns.', linkOffS0: 'Öffne die neueste Mail des Shops.',
    down: 'Diese Seite antwortet gerade nicht', downS: 'Versuch es in einer Minute noch einmal.', again: 'Noch einmal',
    parcel: {
      today: 'Es kommt heute', tomorrow: 'Es kommt morgen', way: 'Es ist unterwegs', comes: 'Ankunft: {day}', noDay: 'Der Paketdienst hat noch keinen Tag genannt.',
      soon: 'Wir packen es gerade', packed: 'Es ist verpackt', soonS: 'Hier siehst du, wann es losgeht.',
      late: 'Es kommt später', newDay: 'Neuer Tag: {day}, nicht {old}', newDayOnly: 'Neuer Tag: {day}', lateNoDay: 'Es sollte am {day} da sein. Der Paketdienst hat noch keinen neuen Tag genannt.',
      here: 'Es ist da', hereS: 'Zugestellt am {day} um {time}', hereS0: 'Der Paketdienst sagt: Es ist zugestellt.',
      missed: 'Der Fahrer hat dich nicht erreicht', missedS: 'Wähle beim Paketdienst einen neuen Tag oder Ort.', problem: 'Unterwegs gibt es ein Problem', problemS: 'Schreib uns. Wir fragen den Paketdienst.',
      back: 'Es geht zu uns zurück', backS: 'Schreib uns, dann finden wir einen Weg.', cancelled: 'Dieses Paket wurde storniert', cancelledS: 'Schreib uns, wenn du das nicht erwartet hast.',
      lost: 'Wir finden dieses Paket nicht', lostS: 'Prüfe die Nummer in deiner Mail oder schreib uns.', lostS0: 'Prüfe die Nummer in deiner Mail.', again: 'Nummer noch einmal eingeben', look: 'Suchen', type: 'Gib zuerst die Nummer ein',
      from: 'abgefahren', fromNext: 'hier geht es los', now: 'ist jetzt hier', to: 'deine Stadt', steps: { order: 'Wir haben deine Bestellung', packed: 'Verpackt', left: 'Bei uns abgeholt', way: 'Unterwegs', driver: 'Beim Fahrer', door: 'An deiner Tür' },
      carrier: 'Tag oder Ort bei {carrier} ändern', carrierOnly: 'Seite des Paketdienstes öffnen', copy: 'Kopieren', copied: 'Kopiert', number: 'Paketnummer', items: 'In diesem Paket', size: 'Größe', path: 'Der Weg des Pakets',
    },
    mails: {
      title: 'Du bekommst keine Mails mehr zu Bewertungen', sub: 'Das ist schon gespeichert. Du musst nichts mehr tun.', yes1: 'Mails zu deiner Bestellung und deinem Paket', yes2: 'Antworten, wenn du uns schreibst', no1: 'Bitten um eine Bewertung',
      undo: 'Das war ein Versehen: wieder senden', all: 'Für:', back: 'Du bekommst sie wieder', backS: 'Nach einer Bestellung fragen wir dich wieder nach einer Bewertung.', failed: 'Das hat nicht geklappt. Bitte drück noch einmal.',
      offTitle: 'Dieser Link hat nicht funktioniert', offS: 'Schreib uns, dann nehmen wir dich von der Liste.',
    },
    happy: {
      title: 'Danke!', sub: 'Schön, dass mit deiner Bestellung alles gut ist.', more: 'Möchtest du es anderen sagen?', moreS: 'Gut oder schlecht: Deine Worte helfen anderen.', button: 'Bewertung schreiben', later: 'Du kannst diese Seite schließen.', order: 'Deine Bestellung',
      channel: '{channel} fragt dich selbst nach einer Bewertung. Wir senden nichts mehr.', tell: 'Sag dem Shop: alles gut', told: 'Der Shop weiß es jetzt. Danke!',
    },
    unhappy: {
      title: 'Das tut uns leid. Was war falsch?', sub: 'Deine Antwort geht an einen Menschen bei {shop}, nicht an eine Maschine.', words: 'Erzähl uns mehr (wenn du magst)', want: 'Was hilft dir?',
      reasons: { SIZE: 'Falsche Größe', LATE: 'Kam zu spät', BROKEN: 'Kaputt', PHOTO: 'Nicht wie auf dem Foto', WRONG_ITEM: 'Falscher Artikel', OTHER: 'Etwas anderes' }, wishes: { SIZE: 'Andere Größe', MONEY: 'Geld zurück', ANSWER: 'Eine Antwort', NOTHING: 'Nichts, nur sagen' },
      photo: 'Foto hinzufügen', photoOff: 'Dieses Foto entfernen', photoMax: 'Höchstens {n} Fotos', photoBig: 'Dieses Foto ist zu groß (höchstens 10 MB).', photoKind: 'Diese Datei ist kein Foto.', send: 'Senden', sending: 'Wird gesendet…', pick: 'Drück zuerst, was falsch war',
      review: 'Du kannst auch öffentlich bewerten:', reviewButton: 'Bewertung schreiben', failed: 'Das kam nicht an. Deine Worte bleiben hier: Drück noch einmal.', done: 'Danke. Wir haben deine Antwort.', doneS: 'Wir schreiben dir so bald wie möglich an die Adresse deiner Bestellung.', doneNothing: 'Du musst nichts mehr tun.', more: 'Noch etwas sagen',
    },
  },
  fr: {
    ask: 'Une question ?', write: 'Écris-nous', shop: 'la boutique',
    linkOff: 'Ce lien ne fonctionne plus', linkOffS: 'Ouvre notre dernier mail, ou écris-nous.', linkOffS0: 'Ouvre le dernier mail de la boutique.',
    down: 'Cette page ne répond pas', downS: 'Réessaie dans une minute.', again: 'Réessayer',
    parcel: {
      today: 'Il arrive aujourd’hui', tomorrow: 'Il arrive demain', way: 'Il est en route', comes: 'Arrivée : {day}', noDay: 'Le transporteur n’a pas encore donné de jour.',
      soon: 'Nous le préparons', packed: 'Il est emballé', soonS: 'Tu vois ici quand il part.',
      late: 'Il arrive plus tard', newDay: 'Nouveau jour : {day}, pas {old}', newDayOnly: 'Nouveau jour : {day}', lateNoDay: 'Il devait arriver {day}. Le transporteur n’a pas encore donné de nouveau jour.',
      here: 'Il est arrivé', hereS: 'Livré {day} à {time}', hereS0: 'Le transporteur dit qu’il est livré.',
      missed: 'Le livreur ne t’a pas trouvé', missedS: 'Choisis un nouveau jour ou un lieu chez le transporteur.', problem: 'Il y a un problème en route', problemS: 'Écris-nous. Nous demandons au transporteur.',
      back: 'Il revient chez nous', backS: 'Écris-nous, et nous trouvons une solution.', cancelled: 'Ce colis a été annulé', cancelledS: 'Écris-nous si tu ne t’y attendais pas.',
      lost: 'Nous ne trouvons pas ce colis', lostS: 'Vérifie le numéro dans ton mail, ou écris-nous.', lostS0: 'Vérifie le numéro dans ton mail.', again: 'Écris encore le numéro', look: 'Chercher', type: 'Écris d’abord le numéro',
      from: 'parti', fromNext: 'part d’ici', now: 'est ici', to: 'ta ville', steps: { order: 'Nous avons ta commande', packed: 'Emballé', left: 'Parti de chez nous', way: 'En route', driver: 'Avec le livreur', door: 'À ta porte' },
      carrier: 'Changer le jour ou le lieu chez {carrier}', carrierOnly: 'Ouvrir la page du transporteur', copy: 'Copier', copied: 'Copié', number: 'Numéro du colis', items: 'Dans ce colis', size: 'Taille', path: 'Le chemin du colis',
    },
    mails: {
      title: 'Tu ne reçois plus de demandes d’avis', sub: 'C’est noté. Tu n’as rien d’autre à faire.', yes1: 'Les mails sur ta commande et ton colis', yes2: 'Nos réponses quand tu nous écris', no1: 'Les demandes d’avis',
      undo: 'C’était une erreur : envoyez-les encore', all: 'Pour :', back: 'Tu les reçois de nouveau', backS: 'Après une commande, nous te demandons de nouveau un avis.', failed: 'Cela n’a pas marché. Appuie encore une fois.',
      offTitle: 'Ce lien n’a pas fonctionné', offS: 'Écris-nous, et nous te retirons de la liste.',
    },
    happy: {
      title: 'Merci !', sub: 'Nous sommes heureux que ta commande te plaise.', more: 'Tu veux le dire aux autres ?', moreS: 'Bien ou mal : tes mots aident les autres.', button: 'Écrire un avis', later: 'Tu peux fermer cette page.', order: 'Ta commande',
      channel: '{channel} te demande un avis lui-même. Nous n’envoyons rien de plus.', tell: 'Dis-le à la boutique : tout va bien', told: 'La boutique le sait. Merci !',
    },
    unhappy: {
      title: 'Nous sommes désolés. Qu’est-ce qui n’allait pas ?', sub: 'Ta réponse va à une personne de {shop}, pas à une machine.', words: 'Dis-nous en plus (si tu veux)', want: 'Qu’est-ce qui t’aide ?',
      reasons: { SIZE: 'Mauvaise taille', LATE: 'Arrivé en retard', BROKEN: 'Cassé', PHOTO: 'Pas comme sur la photo', WRONG_ITEM: 'Mauvais article', OTHER: 'Autre chose' }, wishes: { SIZE: 'Une autre taille', MONEY: 'Un remboursement', ANSWER: 'Une réponse', NOTHING: 'Rien, juste le dire' },
      photo: 'Ajouter une photo', photoOff: 'Retirer cette photo', photoMax: '{n} photos au plus', photoBig: 'Cette photo est trop grande (10 Mo au plus).', photoKind: 'Ce fichier n’est pas une photo.', send: 'Envoyer', sending: 'Envoi…', pick: 'Appuie d’abord sur ce qui n’allait pas',
      review: 'Tu peux aussi écrire un avis public :', reviewButton: 'Écrire un avis', failed: 'Ce n’est pas arrivé. Tes mots restent ici : appuie encore.', done: 'Merci. Nous avons ta réponse.', doneS: 'Nous t’écrivons dès que possible, à l’adresse de ta commande.', doneNothing: 'Tu n’as rien d’autre à faire.', more: 'Nous dire encore une chose',
    },
  },
  es: {
    ask: '¿Una pregunta?', write: 'Escríbenos', shop: 'la tienda',
    linkOff: 'Este enlace ya no funciona', linkOffS: 'Abre nuestro último correo o escríbenos.', linkOffS0: 'Abre el último correo de la tienda.',
    down: 'Esta página no responde ahora', downS: 'Inténtalo otra vez en un minuto.', again: 'Otra vez',
    parcel: {
      today: 'Llega hoy', tomorrow: 'Llega mañana', way: 'Está en camino', comes: 'Llegada: {day}', noDay: 'El transportista aún no ha dicho un día.',
      soon: 'Lo estamos preparando', packed: 'Está empaquetado', soonS: 'Aquí ves cuándo sale.',
      late: 'Llega más tarde', newDay: 'Nuevo día: {day}, no {old}', newDayOnly: 'Nuevo día: {day}', lateNoDay: 'Debía llegar el {day}. El transportista aún no ha dicho un nuevo día.',
      here: 'Ha llegado', hereS: 'Entregado el {day} a las {time}', hereS0: 'El transportista dice que está entregado.',
      missed: 'El repartidor no te encontró', missedS: 'Elige un nuevo día o un lugar en el transportista.', problem: 'Hay un problema en el camino', problemS: 'Escríbenos. Preguntamos al transportista.',
      back: 'Vuelve a nosotros', backS: 'Escríbenos y buscamos una solución.', cancelled: 'Este paquete se ha cancelado', cancelledS: 'Escríbenos si no lo esperabas.',
      lost: 'No encontramos este paquete', lostS: 'Mira el número en tu correo o escríbenos.', lostS0: 'Mira el número en tu correo.', again: 'Escribe otra vez el número', look: 'Buscar', type: 'Escribe primero el número',
      from: 'ha salido', fromNext: 'sale de aquí', now: 'está aquí', to: 'tu ciudad', steps: { order: 'Tenemos tu pedido', packed: 'Empaquetado', left: 'Ha salido', way: 'En camino', driver: 'Con el repartidor', door: 'En tu puerta' },
      carrier: 'Cambiar día o lugar en {carrier}', carrierOnly: 'Abrir la página del transportista', copy: 'Copiar', copied: 'Copiado', number: 'Número del paquete', items: 'En este paquete', size: 'Talla', path: 'El camino del paquete',
    },
    mails: {
      title: 'Ya no recibes peticiones de reseña', sub: 'Ya está anotado. No tienes que hacer nada más.', yes1: 'Los correos de tu pedido y tu paquete', yes2: 'Las respuestas cuando nos escribes', no1: 'Peticiones de reseña',
      undo: 'Fue un error: enviádmelas otra vez', all: 'Para:', back: 'Las recibes otra vez', backS: 'Después de un pedido te pedimos otra vez una reseña.', failed: 'No ha funcionado. Pulsa otra vez.',
      offTitle: 'Este enlace no ha funcionado', offS: 'Escríbenos y te quitamos de la lista.',
    },
    happy: {
      title: '¡Gracias!', sub: 'Nos alegra que tu pedido haya ido bien.', more: '¿Quieres contarlo a otros?', moreS: 'Bien o mal: tus palabras ayudan a otros.', button: 'Escribir una reseña', later: 'Puedes cerrar esta página.', order: 'Tu pedido',
      channel: '{channel} te pide la reseña por su cuenta. No enviamos nada más.', tell: 'Díselo a la tienda: todo bien', told: 'La tienda ya lo sabe. ¡Gracias!',
    },
    unhappy: {
      title: 'Lo sentimos. ¿Qué ha ido mal?', sub: 'Tu respuesta va a una persona de {shop}, no a una máquina.', words: 'Cuéntanos más (si quieres)', want: '¿Qué te ayuda?',
      reasons: { SIZE: 'Talla equivocada', LATE: 'Llegó tarde', BROKEN: 'Roto', PHOTO: 'No es como en la foto', WRONG_ITEM: 'Artículo equivocado', OTHER: 'Otra cosa' }, wishes: { SIZE: 'Otra talla', MONEY: 'El dinero', ANSWER: 'Una respuesta', NOTHING: 'Nada, solo decirlo' },
      photo: 'Añadir una foto', photoOff: 'Quitar esta foto', photoMax: '{n} fotos como máximo', photoBig: 'Esta foto es demasiado grande (10 MB como máximo).', photoKind: 'Este archivo no es una foto.', send: 'Enviar', sending: 'Enviando…', pick: 'Pulsa primero qué ha ido mal',
      review: 'También puedes escribir una reseña pública:', reviewButton: 'Escribir una reseña', failed: 'No ha llegado. Tus palabras se quedan aquí: pulsa otra vez.', done: 'Gracias. Tenemos tu respuesta.', doneS: 'Te escribimos en cuanto podamos, a la dirección de tu pedido.', doneNothing: 'No tienes que hacer nada más.', more: 'Decirnos otra cosa',
    },
  },
}

/** Fills `{name}` places. */
export const fill = (text: string, values: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole))
