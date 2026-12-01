import { createClient } from '@supabase/supabase-js';
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from 'astro:env/client';

// le due variabili sono controllate alla build (env.schema in astro.config.mjs)
export const supabase = createClient(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY);

export const BUCKET = 'products';

export type Category = {
  id: number;
  name: string;
  slug: string;
  position: number;
};

export type Product = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  category_id: number | null;
  image_path: string | null;
  is_available: boolean;
  position: number;
};

/**
 * colonne di products lette dal sito e dal pannello. I prezzi non si usano più
 * (vendono i negozi, ognuno con i suoi): le colonne price/unit/weight_g restano
 * nel database ma il sito non le legge.
 */
export const PRODUCT_COLUMNS = 'id, name, slug, description, category_id, image_path, is_available, position';

/** Negozio che vende i formaggi (pagina "Dove trovarci") */
export type Store = {
  id: string;
  name: string;
  address: string | null;
  town: string;
  is_visible: boolean;
  position: number;
};

export const STORE_COLUMNS = 'id, name, address, town, is_visible, position';

/** link a Google Maps per il negozio (ricerca per nome e indirizzo, niente chiave API) */
export const mapUrl = (s: Pick<Store, 'name' | 'address' | 'town'>) =>
  'https://www.google.com/maps/search/?api=1&query=' +
  encodeURIComponent([s.name, s.address, s.town].filter(Boolean).join(', '));

/** true se la foto è un indirizzo web completo (es. foto di prova) e non un file del bucket */
export const isExternal = (path: string | null) => !!path && /^https?:\/\//i.test(path.trim());

/** URL pubblico della foto, o null se il prodotto non ha foto */
export const imageUrl = (path: string | null) => {
  const p = path?.trim();
  if (!p) return null;
  if (isExternal(p)) return p;
  return supabase.storage.from(BUCKET).getPublicUrl(p).data.publicUrl;
};

/** "Caciò" → "Cacio" (toglie accenti e segni diacritici) */
export const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** "Caciotta di Montagna" → "caciotta-di-montagna" */
export const slugify = (s: string) =>
  stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
