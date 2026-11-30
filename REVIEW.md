# Code review — Le Corti Bianche

Data: 30/11/2026 · Branch: `sito-completo` (commit `7af7f47`)

## Ambito e metodo

- **Stack:** Astro 7.4 in output statico su Netlify. Supabase fornisce auth, Postgres con RLS e storage pubblico, ed è usato **solo nel browser** con la chiave anon (nessun codice Supabase gira alla build).
- **Moduli analizzati:**
  1. pannello admin e sicurezza dei dati (`src/scripts/admin.ts`, `src/pages/admin/`, `src/lib/supabase.ts`, `src/lib/image.ts`, `supabase/schema.sql`);
  2. flusso pubblico dei prodotti (`src/lib/products.ts`, `src/pages/prodotti/`, `src/pages/products/`, `src/components/ProdottiHome.astro`, config);
  3. componenti UI e script client (`src/components/*`, `src/layouts/`, `src/scripts/hero.ts`, `src/scripts/reveal.ts`, `src/styles/global.css`).
- **Esclusi:** `node_modules/`, `dist/`, `.astro/`, `package-lock.json` e i fotogrammi in `public/frames/`, di cui ho controllato solo numero e nomi.
- **Verifica:** ogni punto è stato riletto sul codice attuale. Dove il comportamento dipende da una libreria, l'ho controllato nel sorgente installato in `node_modules`: Astro `create-manifest.js`, `@supabase/storage-js`, `@supabase/auth-js`.

### Cosa funziona già bene

- **RLS corretta.** La tabella `admins` non ha policy ed è quindi illeggibile dal client. `is_admin()` è `security definer` con `search_path = ''`, e tutte le scritture su tabelle e storage passano da `is_admin()`. Anche con le registrazioni attive, un utente nuovo non può modificare nulla.
- **Nessun XSS.** In `src/` non ci sono `innerHTML` né `set:html`. I dati del database finiscono nella pagina solo tramite `textContent` e `new Option()`. Inoltre `isExternal` accetta solo `http(s)://`, quindi un URL `javascript:` non è possibile.
- **Upload sicuri.** I file caricati prendono un nome `crypto.randomUUID()` con un'estensione ricavata dal blob ricodificato, quindi non c'è path traversal.
- **Nessun segreto nel repo.** `.env` è ignorato e `.env.example` contiene solo segnaposto.
- **Fotogrammi coerenti.** Ci sono 95 fotogrammi per cartella, numerati da `01` a `95`, coerenti con `count: 95` e `padStart(2, '0')` in `hero.ts`. Non ci sono errori di uno.
- **Gestione eventi corretta.** Scroll e resize del hero sono limitati con `requestAnimationFrame`, e l'`IntersectionObserver` smette di osservare gli elementi già comparsi.

---

## Critico

Nessun problema critico trovato.

---

## Importante

### I1. Le foto non vengono mai cancellate dallo storage

- **Dove:** `supabase/schema.sql:63-72`; `src/scripts/admin.ts:269`, `:376`, `:382`
- **Cosa non va:**
  - Lo schema crea policy `insert`, `update` e `delete` su `storage.objects`, ma nessuna `select`.
  - Secondo la documentazione di `remove()` nella libreria installata (`@supabase/storage-js`, commento "RLS policy permissions required: `objects` table permissions: `delete` and `select`"), senza `select` la DELETE non vede le righe. Il risultato è `{ data: [], error: null }`: zero file cancellati e nessun errore.
  - Le tre chiamate a `remove()` (eliminazione di un prodotto, sostituzione o rimozione della foto, pulizia dopo un salvataggio fallito) ignorano comunque il risultato.
- **Perché è un problema:**
  - Ogni foto eliminata o sostituita resta nel bucket **e resta raggiungibile pubblicamente** dal suo URL, perché il bucket è pubblico. Questo vale anche per una foto caricata per sbaglio e tolta con "Togli foto".
  - Lo spazio usato cresce senza limite.
  - Per verificarlo, basta confrontare in Supabase → Storage → products il numero di file con il numero di prodotti che hanno una foto.
- **Fix proposto:**
  ```sql
  create policy "admin read images" on storage.objects
    for select to authenticated using (bucket_id = 'products' and public.is_admin());
  ```
  - La policy vale solo per gli admin, quindi i visitatori continuano a non poter elencare i file.
  - Nel codice, controllare `error` e `data.length` di ogni `remove()`: un toast in `removeProduct`, almeno un `console.warn` nelle pulizie.
  - Infine, eliminare a mano i file orfani già presenti.

### I2. Race in `saveForm`: i dati possono finire sul prodotto sbagliato

- **Dove:** `src/scripts/admin.ts:358-379`, insieme a `openForm` alla riga `:294`
- **Cosa non va:**
  - `editing` è una variabile globale e viene riletta alla riga 370 (`editing ? update…eq('id', editing.id) : insert`). Questo avviene dopo due `await`, `resizeImage` e `upload`, che su un telefono durano secondi.
  - Nel frattempo la scheda si può chiudere: Esc chiude il `<dialog>` in modo nativo, e i pulsanti `[data-cancel]` non vengono disabilitati.
  - Se poi si clicca "Modifica" su un altro prodotto B, `openForm` imposta `editing = B`.
- **Perché è un problema:** il prodotto B viene sovrascritto con nome, slug, prezzo e foto di A, mentre A resta invariato. È una perdita di dati silenziosa in un flusso realistico (foto da telefono e tasto Indietro o Esc).
- **Fix proposto:**
  - All'inizio di `saveForm`, catturare `const target = editing;` e usare solo `target`.
  - Aggiungere un flag `saving` che, durante il salvataggio:
    - blocchi l'evento `cancel` del dialog (`dialog.addEventListener('cancel', e => saving && e.preventDefault())`);
    - blocchi `openForm`;
    - tenga disabilitati i pulsanti `[data-cancel]`.

### I3. Modifiche ed eliminazioni non applicate vengono mostrate come riuscite

- **Dove:** `src/scripts/admin.ts:251` (disponibilità), `:267` (eliminazione prodotto), `:371` (modifica prodotto), `:419-422` (salvataggio categoria), `:436` (eliminazione categoria)
- **Cosa non va:**
  - Con PostgREST, un `update` o `delete` su una riga che non esiste più, o che la RLS esclude, **non restituisce errore**: semplicemente tocca 0 righe.
  - Il codice controlla solo `error` e mostra subito il messaggio di successo.
  - Il ramo `42501` di `friendlyError` (`:53`) scatta solo sugli `insert`.
- **Perché è un problema:**
  - **Due dispositivi:** se due familiari lavorano da due telefoni e uno elimina un prodotto mentre l'altro lo modifica, il secondo vede "Prodotto aggiornato" ma non è stato salvato nulla. In più, la foto appena caricata resta orfana.
  - **Permessi revocati:** un account tolto da `admins` mentre ha la sessione aperta vede "ora è visibile sul sito" senza che cambi nulla.
- **Fix proposto:**
  - Aggiungere `.select('id')` a update e delete, e trattare `data.length === 0` come errore. Esempio di messaggio: "Il prodotto non esiste più o non hai i permessi: ricarico l'elenco".
  - Poi chiamare `refresh()`.

### I4. "Esci" ignora gli errori e chiude la sessione su tutti i dispositivi

- **Dove:** `src/scripts/admin.ts:483-486`
- **Cosa non va:**
  - `supabase.auth.signOut()` usa per default lo scope `global` (`@supabase/auth-js`, `GoTrueClient.js:3439`).
  - Con questo scope, se la chiamata al server fallisce (per esempio offline), la sessione locale **resta** e non viene emesso `SIGNED_OUT`.
  - Il codice ignora `error` e mostra comunque la schermata di login.
- **Perché è un problema:**
  - Su un dispositivo condiviso sembra di essere usciti, ma ricaricando la pagina si rientra nel pannello.
  - Con `global` l'uscita da un telefono chiude la sessione anche sugli altri, e il README prevede un unico account per la famiglia.
- **Fix proposto:** `const { error } = await supabase.auth.signOut({ scope: 'local' }); if (error) console.warn(error);` Con lo scope `local` la sessione del dispositivo viene rimossa sempre, prima ancora della richiesta di rete.

### I5. Tutti i 285 fotogrammi del hero vengono scaricati subito, su ogni dispositivo

- **Dove:** `src/scripts/hero.ts:59-62`
- **Cosa non va:**
  - Al caricamento della home partono subito 285 richieste, circa 6 MB in totale (`latte` 1,5 MB, `cagliata` 2,4 MB, `forma` 2,2 MB).
  - Non si tiene conto di viewport, `navigator.connection.saveData` o rete lenta.
- **Perché è un problema:**
  - Chi non scorre la pagina scarica comunque tutto.
  - Le richieste competono con font e prodotti in home.
  - Ogni fotogramma decodificato occupa circa 2,4 MB di RAM (1024×576×4), quindi sui telefoni c'è rischio di pressione sulla memoria.
- **Fix proposto:**
  - Caricare prima tutta `latte`, poi le clip successive in modo progressivo (quando la precedente è completa, oppure con `requestIdleCallback`).
  - Su mobile o con `saveData`, caricare un fotogramma su due. `nearest()` gestisce già i fotogrammi mancanti.
  - Valutare un set da 640 px per gli schermi piccoli.

### I6. La cache `immutable` dei fotogrammi va contro la procedura di sostituzione

- **Dove:** `netlify.toml:9-12`; `src/scripts/hero.ts:7-8` e `:34`; `README.md:51`
- **Cosa non va:**
  - I fotogrammi sono serviti con `Cache-Control: public, max-age=31536000, immutable`.
  - Il commento in `hero.ts` e il README, invece, dicono di sostituire una clip **rigenerando i file con lo stesso nome**.
- **Perché è un problema:** chi ha già visitato il sito continuerà per un anno a vedere i fotogrammi vecchi. Se ne aveva in cache solo una parte, vedrà una clip con fotogrammi vecchi e nuovi mescolati.
- **Fix proposto:**
  - Mettere una versione nell'URL, per esempio `const FRAMES_V = 1` e `` `/frames/${c.dir}/${n}.webp?v=${FRAMES_V}` ``, oppure una cartella `/frames/v2/<clip>/`.
  - Aggiornare commento e README: "quando cambi i fotogrammi, incrementa `FRAMES_V`".

### I7. Se mancano le variabili d'ambiente, il catalogo resta su "Caricamento…" per sempre

- **Dove:** `src/lib/supabase.ts:3-6`, importato da `src/pages/prodotti/index.astro:22` e `src/components/ProdottiHome.astro:23`
- **Cosa non va:**
  - Se `PUBLIC_SUPABASE_URL` o `PUBLIC_SUPABASE_KEY` mancano o sono vuote (`.env.example:5` ha `PUBLIC_SUPABASE_KEY=` vuoto), `createClient` lancia "supabaseUrl/supabaseKey is required." mentre il modulo viene importato.
  - L'errore avviene quindi fuori dal `try`, e il `catch` che mostra il messaggio all'utente non viene mai eseguito.
  - La build non se ne accorge, perché il codice gira solo nel browser.
- **Perché è un problema:** basta dimenticare le variabili su Netlify per avere un deploy "verde" con home e catalogo bloccati su "Caricamento…", e l'errore visibile solo in console.
- **Fix proposto:** dichiarare le variabili con `env.schema` in `astro.config.mjs`, così la build fallisce se mancano:
  ```js
  env: { schema: {
    PUBLIC_SUPABASE_URL: envField.string({ context: 'client', access: 'public', url: true }),
    PUBLIC_SUPABASE_KEY: envField.string({ context: 'client', access: 'public' }),
  } }
  ```
  e importarle da `astro:env/client` in `supabase.ts`.

### I8. Su mobile la navigazione dell'header sparisce

- **Dove:** `src/components/Header.astro:62-63` (`@media (max-width: 720px) { .link { display: none; } }`)
- **Cosa non va:** sotto i 720 px vengono nascosti Storia, Prodotti e Galleria, e non c'è un menu alternativo. Resta solo "Vieni a trovarci".
- **Perché è un problema:** sul telefono, cioè per la maggior parte dei visitatori, `/prodotti` si raggiunge solo dal footer o dal pulsante in fondo all'anteprima prodotti.
- **Fix proposto:**
  - Un pulsante menu (`<button aria-expanded aria-controls>`) che apre la `nav`, aggiorna `aria-expanded` e si chiude con Esc.
  - In alternativa, lasciare visibile almeno "Prodotti".

---

## Minore

### Bug e logica

| # | Dove | Cosa non va | Fix proposto |
|---|------|-------------|--------------|
| M1 | `src/scripts/admin.ts:421`, `:454` | Lo slug della categoria non viene validato. Un nome come "★" produce `slug = ''`: la prima volta il salvataggio riesce, la seconda dà un 23505 con un messaggio incomprensibile. Su `/prodotti` lo slug diventa l'id della sezione, quindi il link è `href="#"`. I prodotti invece hanno il controllo a `:338`. | Applicare lo stesso controllo `if (!slug)` usato per i prodotti. |
| M2 | `src/scripts/admin.ts:447-459`, `:416`, `:431` | Aggiungi, Salva ed Elimina delle categorie non disabilitano il pulsante durante l'`await`. Un doppio Invio fa partire due insert: il secondo fallisce con "Esiste già…". | Disabilitare il pulsante fino alla risposta, come già fatto per `saveBtn`. |
| M3 | `src/pages/prodotti/index.astro:39`, `:44`, `:53` | L'id della sezione è lo slug della categoria. Una categoria con slug `altri` duplica l'id del gruppo "Altri prodotti", e la barra delle categorie porta alla sezione sbagliata. | Usare un prefisso: `cat-${c.slug}` e `cat--altri`. |
| M4 | `src/scripts/admin.ts:563-565` | Su `SIGNED_OUT` (per esempio un refresh token scaduto) viene mostrato il login, ma il `<dialog>` modale della scheda prodotto resta aperto sopra. | Nell'handler chiamare anche `closeForm()` e svuotare `[data-plist]` e `[data-clist]`. |
| M5 | `src/scripts/admin.ts:433` | Con un solo prodotto il messaggio dice "I suoi 1 prodotti resteranno…". | Gestire il singolare: `used === 1 ? 'Il suo prodotto resterà' : …`. |
| M6 | `src/lib/supabase.ts:33` | La regex di `isExternal` distingue maiuscole e minuscole (`HTTPS://…` viene trattato come un file del bucket e il link si rompe) e accetta `http://`, che su un sito HTTPS dà contenuto misto. Oggi riguarda solo dati inseriti a mano o le foto di prova. | `/^https:\/\//i` più `trim()`, oppure un vincolo `check` su `image_path` nel database. |

### Gestione errori

| # | Dove | Cosa non va | Fix proposto |
|---|------|-------------|--------------|
| M7 | `src/scripts/admin.ts:475-476` | Qualsiasi errore di login (rete assente, rate limit 429, email non confermata) mostra "Email o password non corretti.", e il messaggio è fuorviante. | Distinguere `error.status === 400` dagli altri casi e riusare `friendlyError` per gli errori di rete. |
| M8 | `src/lib/image.ts:33-39`, `src/scripts/admin.ts:541`, `:383` | Un file `image/*` che il browser non sa decodificare (per esempio HEIC su Chrome o Android) supera il controllo e fallisce solo al salvataggio. L'errore arriva grezzo e in inglese ("The source image cannot be decoded."), perché `friendlyError` restituisce `err.message`. | Provare a decodificare già nel `change` di `[data-file]` e mostrare "Formato non supportato, usa JPG o PNG". |
| M9 | `src/pages/admin/index.astro:150` | `initAdmin()` non ha `.catch`. Entrambe le viste partono `hidden`, quindi un'eccezione in `getSession()` o `enter()` lascia una pagina bianca. | `initAdmin().catch((e) => { console.error(e); /* mostra login con messaggio */ })`. |

### Sicurezza (difesa in profondità)

| # | Dove | Cosa non va | Fix proposto |
|---|------|-------------|--------------|
| M10 | `supabase/schema.sql:64` | Il bucket non ha `file_size_limit` né `allowed_mime_types`. La validazione avviene solo nel browser, quindi chi ha una sessione admin e usa l'API direttamente può caricare file di qualsiasi tipo e dimensione (SVG, HTML) su un bucket pubblico. | `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('products','products',true, 2097152, array['image/webp','image/jpeg']);` |
| M11 | `netlify.toml:15-23` | Su `/admin` c'è solo `X-Robots-Tag`. La sessione Supabase è in localStorage, quindi un futuro XSS sul dominio esporrebbe il token. | Per `/admin` e `/admin/*` aggiungere `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY` e `Referrer-Policy: same-origin`. |

### Performance

| # | Dove | Cosa non va | Fix proposto |
|---|------|-------------|--------------|
| M12 | `src/scripts/hero.ts:53` | `lastKey = ''` in `onload` forza un ridisegno del canvas a ogni fotogramma scaricato (285 volte), anche quando il fotogramma mostrato non cambia. La chiave di `draw()` (`:104`) contiene già gli indici `fa`/`fb`, quindi si invalida da sola. | Togliere la riga. |
| M13 | `src/scripts/hero.ts:119-126`, `:134` | Anche dopo aver superato il hero, ogni scroll legge il layout (`getBoundingClientRect`) e riscrive `--p`, che resta a 1. | Attivare il listener solo quando il hero è visibile, con un `IntersectionObserver`, oppure saltare `setProperty` se `p` non è cambiato. |
| M14 | `src/scripts/reveal.ts:3`, chiamata da `src/pages/index.astro:20` e `src/components/ProdottiHome.astro:37` | La seconda chiamata crea un nuovo observer che osserva di nuovo anche gli elementi `.reveal` della home non ancora comparsi. È innocuo ma è lavoro doppio. | `initReveal(root: ParentNode = document)` e in ProdottiHome `initReveal(grid)`. |

### Manutenibilità e coerenza

| # | Dove | Cosa non va | Fix proposto |
|---|------|-------------|--------------|
| M15 | `src/pages/products/index.astro` (tutto il file), `astro.config.mjs:8-10` | Il redirect `/products → /prodotti` fa scartare ad Astro la pagina file-based (`node_modules/astro/dist/core/routing/create-manifest.js:517-520`), senza avviso: il file è codice morto. Inoltre diverge dal resto: `img.src = ''` senza foto (`:41`), nessun `pricePerKg`, un join `categories(name)` inutilizzato e nessun `try/catch`. | Eliminare `src/pages/products/`. |
| M16 | `astro.config.mjs:8-10` | In output statico il redirect diventa una pagina HTML con meta-refresh e stato 200, non un 301. | In `netlify.toml`: `[[redirects]] from = "/products" to = "/prodotti" status = 301`. |
| M17 | `src/components/Footer.astro:15-16`, `:21-22`; `src/components/Visita.astro:14-16`, `:21` | Indirizzo, orari, contatti e link Instagram sono scritti due volte. Compilando i segnaposto è facile aggiornarne uno e dimenticare l'altro. | Un unico `src/data/sito.ts` importato da entrambi i componenti. |
| M18 | `src/scripts/admin.ts:22-27` e `src/lib/products.ts:27-32`; `src/scripts/admin.ts:109-110` e `src/lib/supabase.ts:62-65` | `el()` è duplicato, e lo stesso vale per la rimozione degli accenti in `norm` e `slugify`. | Esportarli da un unico modulo, per esempio `src/lib/dom.ts`, e far riusare a `norm` la logica di `slugify`. |
| M19 | `src/scripts/admin.ts:259` | `cb.closest('li')?.classList.toggle('off', …)` non serve, perché due righe dopo `renderProducts()` ricostruisce la lista. | Togliere la riga. |
| M20 | `src/components/Header.astro:4-9`, `src/layouts/Layout.astro:20`, `:28`, `:49` | La prop `overlay`/`heroOverlay` aggiunge la classe `.overlay`, ma nessun CSS la usa. La sovrapposizione la fa già il `margin-top` negativo in `Hero.astro:54`. | Togliere la prop, oppure darle uno stile (per esempio sfondo trasparente sopra il hero). |
| M21 | `src/components/Footer.astro:22` | La classe `social` non ha regole CSS. | Togliere la classe oppure darle uno stile. |
| M22 | `src/scripts/hero.ts:32`, `src/components/Hero.astro:55` | Il colore di sfondo `#0E0C09` è scritto in due posti. | Una variabile CSS `--hero-bg`, letta in JS con `getComputedStyle`. |
| M23 | `src/lib/supabase.ts:51` | Il commento dice `"€ 2,50 / etto"`, ma `Intl.NumberFormat('it-IT')` produce `"2,50 € / etto"`. | Correggere il commento. |

### Accessibilità e casi senza JavaScript

| # | Dove | Cosa non va | Fix proposto |
|---|------|-------------|--------------|
| M24 | `src/components/Hero.astro:52-53` | Senza JavaScript il hero resta alto 550svh, con il canvas nero e una sola frase visibile. | Applicare l'altezza solo con JS (`:global(.js) .hero { height: 550svh }`, base `100svh`). |
| M25 | `src/components/Galleria.astro:42` | Il contatore della lightbox (`<span data-count>`) cambia con le frecce, ma i lettori di schermo non lo annunciano. | Aggiungere `aria-live="polite"`. |

---

## Domande (scelte che potrebbero essere volute)

1. **Segnaposto e link vuoti.** Molti testi sono ancora segnaposto tra parentesi quadre:
   - `ProdottiHome.astro:12`
   - `Storia.astro`
   - `Visita.astro:10`, `:14-16`
   - `Footer.astro:15-16`, `:21`, `:37`

   Diversi link hanno `href="#"`: Instagram (`Footer.astro:22`, `Visita.astro:21`), "Come arrivare" (`Visita.astro:20`) e Privacy (`Footer.astro:40`). Penso siano da completare prima del lancio. Segnalo in particolare la pagina Privacy, che è obbligatoria.
   **→ Deciso:** i contatti sono in `src/data/sito.ts`. Aggiunta la pagina `/privacy` (bozza breve da far verificare); restano da compilare i segnaposto.
2. **Categoria di default.** Un nuovo prodotto viene assegnato alla prima categoria, non a "Senza categoria" (`src/scripts/admin.ts:312`). È voluto?
   **→ Deciso:** nessuna proposta automatica: la scheda mostra "— Scegli una categoria —" e la categoria è obbligatoria.
3. **Slug delle categorie.** Rinominare una categoria ne rigenera lo slug (`src/scripts/admin.ts:421`), quindi cambia l'ancora `/prodotti#slug` e si rompono i link già condivisi. Va bene così, o lo slug dovrebbe restare fisso?
   **→ Deciso:** il nome delle categorie non si modifica (solo creazione ed eliminazione), quindi lo slug resta fisso. L'ordine resta modificabile.
4. **Catalogo solo lato client.** È una scelta comprensibile per evitare un rebuild a ogni modifica, ma ha dei costi:
   - senza JavaScript, o con il progetto Supabase gratuito in pausa per inattività, non si vede nessun prodotto;
   - le query non hanno timeout;
   - non c'è un `<noscript>`.

   È accettato? In alternativa: un `<noscript>` con i contatti, `.abortSignal(AbortSignal.timeout(10000))` in `loadCatalog`, oppure un rendering alla build con un build hook Netlify.
   **→ Deciso:** resta solo lato client, con timeout di 10 s su `loadCatalog` e un `<noscript>` con i contatti.
5. **Riduzione del movimento.** `prefers-reduced-motion` è gestito per `.reveal` e per lo scroll morbido (`global.css:31`, `:135`). Non lo è per le frasi animate del hero né per lo zoom della galleria. Visto che l'animazione la guida l'utente scorrendo, può essere voluto.
   **→ In discussione:** l'animazione allo scroll è voluta; resta com'è per ora.
6. **Registrazioni disattivate.** Lo schema non può verificarlo (`schema.sql:76`, README). Con la RLS attuale non è un rischio di scrittura, ma conviene controllare nel dashboard che registrazioni e accessi anonimi siano davvero spenti.
   **→ Da verificare nel dashboard:** il sito non ha un modulo di registrazione, ma con la chiave pubblica la registrazione via API resta possibile finché non viene spenta in Supabase.
7. **Prezzo 0.** Lo schema accetta `price >= 0` e il sito mostrerebbe "0,00 € / kg". Serve un caso "prezzo su richiesta"?
   **→ Deciso:** ogni prodotto ha un prezzo: vincolo `price > 0` nel database e nel pannello.
8. **Prezzo al kg.** Viene calcolato solo per l'unità `etto` (`src/lib/supabase.ts:58-59`). Per `pezzo` e `confezione` venduti a peso fisso, l'obbligo del prezzo per unità di misura è coperto in altro modo?
   **→ Deciso:** pezzi e confezioni hanno un peso fisso: nuovo campo `weight_g`, obbligatorio per quelle unità; il sito mostra "da 250 g" e il prezzo al kg.

---

## Riepilogo: interventi più urgenti

1. **Policy `select` su `storage.objects` e controllo dell'esito di `remove()` (I1).** Oggi nessuna foto viene mai cancellata e quelle "tolte" restano pubbliche. Il fix è una riga di SQL più la pulizia dei file orfani.
2. **Correggere la race in `saveForm` (I2).** Bisogna catturare `editing` all'inizio e bloccare la chiusura della scheda durante il salvataggio. È l'unico punto in cui si possono corrompere i dati di un prodotto.
3. **Verificare le righe toccate da update e delete (I3) e usare `signOut({ scope: 'local' })` (I4).** Il pannello non deve mai dire "fatto" quando non è stato fatto, né "sei uscito" quando la sessione è ancora attiva.
4. **Validare le variabili Supabase alla build con `astro:env` (I7).** Un deploy senza variabili oggi passa in silenzio e lascia il catalogo bloccato.
5. **Caricamento progressivo dei fotogrammi con versione nell'URL (I5, I6).** È il problema più pesante per i visitatori da telefono e rende sicura la sostituzione delle clip.
