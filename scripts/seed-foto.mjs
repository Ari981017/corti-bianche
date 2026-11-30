/**
 * Carica nel bucket `products` le foto di prova dei 10 prodotti demo
 * e aggiorna `products.image_path`.
 *
 * Uso (dalla cartella del progetto):
 *   1. in .env aggiungi le credenziali del tuo utente admin:
 *        ADMIN_EMAIL=...
 *        ADMIN_PASSWORD=...
 *   2. npm run seed:foto
 *
 * Accede come admin, quindi valgono le stesse regole RLS del pannello:
 * non serve (e non va usata) la chiave service_role.
 * Le foto sono di Unsplash (licenza gratuita, uso commerciale consentito):
 * sono solo di prova, da sostituire con quelle vere prima dell'apertura.
 */
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

try {
  process.loadEnvFile('.env');
} catch {
  console.error('File .env non trovato: lancia lo script dalla cartella del progetto.');
  process.exit(1);
}

const { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!PUBLIC_SUPABASE_URL || !PUBLIC_SUPABASE_KEY || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('Mancano variabili in .env: servono PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY, ADMIN_EMAIL, ADMIN_PASSWORD.');
  process.exit(1);
}

const BUCKET = 'products';

// slug del prodotto → id della foto su Unsplash
const FOTO = {
  'caciotta-fresca': 'photo-1683314573422-649a3c6ad784',
  'primo-sale': 'photo-1624806992066-5ffcf7ca186b',
  'tosella': 'photo-1683314573424-b0da0c795a07',
  'latteria-60-giorni': 'photo-1668104129962-66e931ec9a61',
  'stagionato-12-mesi': 'photo-1764207594001-32e4519ebf5d',
  'ricotta-fresca': 'photo-1587185717368-4d92f8de4ad2',
  'ricotta-affumicata': 'photo-1661349008073-136bed6e6788',
  'burro-di-panna': 'photo-1603596310923-dbb12732f9c7',
  'yogurt-bianco': 'photo-1581868164904-77b124b80242',
  'formaggio-alle-erbe': 'photo-1795704812474-0f87a966edf7',
};

// stessa dimensione delle foto caricate dal pannello: 900 px, WebP
const unsplashUrl = (id) => `https://images.unsplash.com/${id}?w=900&h=900&fit=crop&q=75&fm=webp`;
const isExternal = (p) => !!p && /^https?:\/\//.test(p);

const supabase = createClient(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY, {
  auth: { persistSession: false },
});

const { error: loginError } = await supabase.auth.signInWithPassword({
  email: ADMIN_EMAIL,
  password: ADMIN_PASSWORD,
});
if (loginError) {
  console.error('Accesso non riuscito:', loginError.message);
  process.exit(1);
}

let ok = 0;
for (const [slug, id] of Object.entries(FOTO)) {
  const label = slug.padEnd(22);
  try {
    const { data: prod, error: readError } = await supabase
      .from('products')
      .select('id, image_path')
      .eq('slug', slug)
      .maybeSingle();
    if (readError) throw readError;
    if (!prod) {
      console.log(`${label} saltato: prodotto non trovato`);
      continue;
    }

    const res = await fetch(unsplashUrl(id));
    if (!res.ok) throw new Error(`download fallito (HTTP ${res.status})`);
    const bytes = new Uint8Array(await res.arrayBuffer());

    const path = `${randomUUID()}.webp`;
    const up = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: 'image/webp' });
    if (up.error) throw up.error;

    const { error: updError } = await supabase.from('products').update({ image_path: path }).eq('id', prod.id);
    if (updError) {
      await supabase.storage.from(BUCKET).remove([path]);
      throw updError;
    }

    // la foto precedente, se era nel bucket, non serve più
    if (prod.image_path && !isExternal(prod.image_path)) {
      await supabase.storage.from(BUCKET).remove([prod.image_path]);
    }

    ok++;
    console.log(`${label} ok  → ${path} (${Math.round(bytes.length / 1024)} KB)`);
  } catch (e) {
    console.log(`${label} ERRORE: ${e.message ?? e}`);
  }
}

await supabase.auth.signOut();
console.log(`\nFatto: ${ok} foto su ${Object.keys(FOTO).length} caricate nel bucket "${BUCKET}".`);
