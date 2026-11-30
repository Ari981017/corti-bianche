import { createClient } from '@supabase/supabase-js';
import { PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY } from 'astro:env/client';

// le due variabili sono controllate alla build (env.schema in astro.config.mjs)
export const supabase = createClient(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_KEY);

export const BUCKET = 'products';

export type Unit = 'kg' | 'etto' | 'pezzo' | 'confezione';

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
  price: number;
  unit: Unit;
  category_id: number | null;
  image_path: string | null;
  is_available: boolean;
  position: number;
  /** peso in grammi di un pezzo o di una confezione (per il prezzo al kg) */
  weight_g: number | null;
};

/** colonne di products lette dal sito e dal pannello */
export const PRODUCT_COLUMNS =
  'id, name, slug, description, price, unit, weight_g, category_id, image_path, is_available, position';

/** true se la foto è un indirizzo web completo (es. foto di prova) e non un file del bucket */
export const isExternal = (path: string | null) => !!path && /^https?:\/\//i.test(path.trim());

/** URL pubblico della foto, o null se il prodotto non ha foto */
export const imageUrl = (path: string | null) => {
  const p = path?.trim();
  if (!p) return null;
  if (isExternal(p)) return p;
  return supabase.storage.from(BUCKET).getPublicUrl(p).data.publicUrl;
};

const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });

const unitLabel: Record<Unit, string> = {
  kg: 'kg',
  etto: 'etto',
  pezzo: 'pezzo',
  confezione: 'confezione',
};

type Priced = { price: number; unit: Unit; weight_g?: number | null };

/** true per le unità vendute a pezzo/confezione, che hanno bisogno del peso */
export const soldByPiece = (unit: Unit) => unit === 'pezzo' || unit === 'confezione';

/** "500 g", "1,2 kg" */
const formatWeight = (g: number) => (g >= 1000 ? `${(g / 1000).toLocaleString('it-IT')} kg` : `${g} g`);

/** "2,50 € / etto", "4,00 € / confezione da 250 g" */
export const formatPrice = ({ price, unit, weight_g }: Priced) => {
  const base = `${eur.format(price)} / ${unitLabel[unit] ?? unit}`;
  return soldByPiece(unit) && weight_g ? `${base} da ${formatWeight(weight_g)}` : base;
};

/**
 * Prezzo al kg, da mostrare accanto al prezzo quando non è già al kg
 * (obbligo di indicare il prezzo per unità di misura). null se non serve
 * o se di un pezzo/confezione non è stato indicato il peso.
 */
export const pricePerKg = ({ price, unit, weight_g }: Priced) => {
  if (unit === 'etto') return `${eur.format(price * 10)} / kg`;
  if (soldByPiece(unit) && weight_g) return `${eur.format((price * 1000) / weight_g)} / kg`;
  return null;
};

/** "Caciò" → "Cacio" (toglie accenti e segni diacritici) */
export const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** "Caciotta di Montagna" → "caciotta-di-montagna" */
export const slugify = (s: string) =>
  stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
