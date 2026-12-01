# La Riviera

Sito del caseificio La Riviera Soc. Agr.: Astro + Supabase, pubblicato su Netlify.

## Avvio in locale

```sh
cp .env.example .env   # inserisci URL e chiave anon/publishable di Supabase
npm install
npm run dev            # http://localhost:4321
```

## Pagine

| Percorso    | Cosa c'è |
| :---------- | :------- |
| `/`         | Scena video guidata dallo scroll, storia, anteprima prodotti, galleria, apertura |
| `/prodotti` | Catalogo completo, filtrabile per categoria (dati letti da Supabase) |
| `/dove-trovarci` | Negozi che vendono i formaggi, raggruppati per paese, e invito per nuovi rivenditori |
| `/admin`    | Pannello per la famiglia: accesso, prodotti, foto, categorie, negozi |

## Struttura

```text
public/frames/{latte,cagliata,forma}/NN.webp   fotogrammi della scena iniziale
public/img/la-riviera.webp                     logo originale (scuro su chiaro)
public/img/logo-la-riviera-chiaro.webp         logo in versione chiara (piè di pagina)
public/img/scritta-la-riviera.svg              scritta del logo (header, scena iniziale)
public/favicon.svg, favicon.ico                icona del sito (R del logo)
src/components/                                sezioni della home, header, footer
src/scripts/hero.ts                            animazione allo scroll (clip, dissolvenze)
src/scripts/admin.ts                           logica del pannello
src/lib/supabase.ts                            client, tipi, link alla mappa dei negozi
src/lib/products.ts                            lettura catalogo e negozi, schede prodotto e negozio
src/lib/image.ts                               ridimensionamento foto prima dell'upload
supabase/schema.sql                            schema di riferimento (tabelle, RLS, storage)
supabase/migrations/                           script per aggiornare un progetto Supabase già esistente
```

## Pannello admin

1. In Supabase crea l'utente (Authentication → Users → Add user).
2. Aggiungilo agli admin: `insert into public.admins (user_id) values ('UUID');`
3. Registrazioni pubbliche e accessi anonimi devono restare disattivati.

Su un progetto già esistente esegui anche, una volta sola, gli script in `supabase/migrations/` (SQL editor di Supabase).

Le modifiche fatte nel pannello compaiono subito sul sito: le pagine leggono i dati da Supabase a ogni visita, senza ripubblicare.

## Sostituire i video della scena iniziale

La scena esiste in due forme: sul computer i fotogrammi seguono lo scroll, su telefoni e tablet
parte da sola un video unico. Quando cambi una clip vanno rifatti entrambi.

**Fotogrammi** (computer): da ogni clip uno ogni due, larghi 1024 px, in WebP:

```sh
ffmpeg -i clip.mp4 -an -vf "select=not(mod(n\,2)),scale=1024:-2" -vsync vfr -c:v libwebp -quality 60 %02d.webp
```

Mettili in `public/frames/<clip>/` e, se il numero cambia, aggiorna `count` in `src/scripts/hero.ts`.

**Video** (telefoni e tablet): le tre clip montate con dissolvenze di 1 secondo, senza audio:

```sh
ffmpeg -i latte.mp4 -i cagliata.mp4 -i forma.mp4 -filter_complex \
  "[0:v][1:v]xfade=transition=fade:duration=1:offset=6.93[a];[a][2:v]xfade=transition=fade:duration=1:offset=13.86,format=yuv420p[v]" \
  -map "[v]" -an -c:v libx264 -preset slow -crf 28 -profile:v high -movflags +faststart public/video/scena.mp4
```

Gli `offset` sono "durata della clip − 1 s" (le clip attuali durano 7,93 s). Se le durate cambiano,
aggiorna gli offset e `FILM_MAP` in `src/scripts/hero.ts`, che collega i tempi del video alle frasi.

Infine incrementa `ASSETS_V` in `src/scripts/hero.ts`: fotogrammi e video restano in cache per un
anno, e senza una versione nuova chi ha già visitato il sito continuerebbe a vedere quelli vecchi.

## Netlify

Build: `npm run build`, cartella `dist` (già in `netlify.toml`).
Variabili d'ambiente: `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_KEY`.
