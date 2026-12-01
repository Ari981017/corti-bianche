import { supabase, imageUrl, mapUrl, PRODUCT_COLUMNS, STORE_COLUMNS, type Category, type Product, type Store } from './supabase';
import { el } from './dom';

/** oltre questo tempo si smette di aspettare e si mostra il messaggio di errore */
const TIMEOUT_MS = 10_000;

/**
 * Legge prodotti e categorie da Supabase.
 * Le regole RLS restituiscono ai visitatori solo i prodotti disponibili.
 */
export async function loadCatalog(limit?: number) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let q = supabase
    .from('products')
    .select(PRODUCT_COLUMNS)
    // filtro esplicito: se chi guarda è loggato come admin, le regole RLS
    // gli farebbero vedere anche i prodotti nascosti
    .eq('is_available', true)
    .order('position')
    .order('name')
    .abortSignal(signal);
  if (limit) q = q.limit(limit);

  const [prod, cat] = await Promise.all([
    q,
    supabase.from('categories').select('id, name, slug, position').order('position').order('name').abortSignal(signal),
  ]);
  if (prod.error) throw prod.error;
  if (cat.error) throw cat.error;
  return { products: (prod.data ?? []) as Product[], categories: (cat.data ?? []) as Category[] };
}

/** Crea la scheda di un prodotto (testi inseriti con textContent, mai come HTML) */
export function productCard(p: Product, categoryName?: string) {
  const card = el('article', 'pcard');

  const media = el('div', 'pcard-img');
  const src = imageUrl(p.image_path);
  if (src) {
    const img = el('img');
    img.src = src;
    img.alt = p.name;
    img.loading = 'lazy';
    img.decoding = 'async';
    media.append(img);
  } else {
    media.classList.add('ph');
    media.append(el('span', 'ph-label', 'Foto in arrivo'));
  }

  const body = el('div', 'pcard-body');
  if (categoryName) body.append(el('span', 'pcard-cat', categoryName));
  body.append(el('h3', undefined, p.name));
  if (p.description) body.append(el('p', 'pcard-desc', p.description));

  card.append(media, body);
  return card;
}

/**
 * Legge i negozi visibili, in ordine di paese e poi di posizione scelta nel pannello.
 */
export async function loadStores() {
  const { data, error } = await supabase
    .from('stores')
    .select(STORE_COLUMNS)
    // come per i prodotti: un admin loggato vedrebbe anche i nascosti
    .eq('is_visible', true)
    .order('town')
    .order('position')
    .order('name')
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw error;
  return (data ?? []) as Store[];
}

/** Crea la scheda di un negozio (testi inseriti con textContent, mai come HTML) */
export function storeCard(s: Store) {
  const card = el('article', 'scard');
  card.append(el('h3', undefined, s.name));
  const where = el('p', 'scard-addr');
  if (s.address) where.append(document.createTextNode(s.address), el('br'));
  where.append(document.createTextNode(s.town));
  card.append(where);
  const a = el('a', 'scard-map', 'Apri nella mappa');
  a.href = mapUrl(s);
  a.target = '_blank';
  a.rel = 'noopener';
  card.append(a);
  return card;
}
