/**
 * Pannello admin: accesso, prodotti (crea / modifica / elimina / disponibilità),
 * categorie e negozi (dove si trovano i formaggi). La sicurezza vera la fanno le policy RLS su Supabase:
 * qui controlliamo solo `is_admin()` per mostrare un messaggio chiaro.
 */
import {
  supabase,
  BUCKET,
  imageUrl,
  isExternal,
  mapUrl,
  slugify,
  stripAccents,
  PRODUCT_COLUMNS,
  STORE_COLUMNS,
  type Category,
  type Product,
  type Store,
} from '../lib/supabase';
import { resizeImage } from '../lib/image';
import { el } from '../lib/dom';

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

let products: Product[] = [];
let categories: Category[] = [];
let stores: Store[] = [];
/** messaggio da mostrare nella scheda Negozi se non si riescono a leggere */
let storesError: string | null = null;

// stato della scheda aperta
type Photo = Awaited<ReturnType<typeof resizeImage>>;
let editing: Product | null = null;
/** foto scelta, già in preparazione (rimpicciolita appena selezionata) */
let newPhoto: Promise<Photo> | null = null;
let removePhoto = false;
let slugTouched = false;
let previewUrl: string | null = null;
/** true mentre la scheda sta salvando: non si può chiudere né riaprire */
let saving = false;

// ---------- messaggi ----------
let toastTimer = 0;
function toast(msg: string, error = false) {
  const t = $('[data-toast]');
  t.textContent = msg;
  t.classList.toggle('err', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), error ? 6000 : 3000);
}

/** codice interno per update/delete che non hanno toccato nessuna riga */
const GONE = 'gone';

function friendlyError(e: unknown) {
  const err = e as { code?: string; message?: string };
  if (err?.code === GONE)
    return "Non salvato: il dato non esiste più (forse eliminato da un altro dispositivo) o l'account non ha i permessi. Ho ricaricato l'elenco.";
  if (err?.code === '42P01' || err?.code === 'PGRST205')
    return 'Nel database manca la tabella dei negozi: va eseguito lo script supabase/migrations/2026-12-01-negozi.sql.';
  if (err?.code === '23505') return 'Esiste già un prodotto o una categoria con questo indirizzo (slug): cambialo.';
  if (err?.code === '42501' || /row-level security/i.test(err?.message ?? ''))
    return 'Permesso negato: questo account non può modificare i dati.';
  if (/fetch|network/i.test(err?.message ?? '')) return 'Connessione assente: riprova tra poco.';
  return err?.message || 'Qualcosa non ha funzionato. Riprova.';
}

const isGone = (e: unknown) => (e as { code?: string } | null)?.code === GONE;

/** mostra l'errore; se il dato non c'è più ricarica l'elenco */
function fail(e: unknown) {
  toast(friendlyError(e), true);
  if (isGone(e)) void refresh();
}

/**
 * Con le regole RLS, update e delete su righe sparite o non permesse non danno
 * errore: non toccano niente e basta. Per questo le query chiedono indietro gli
 * id (`.select('id')`) e qui "0 righe" diventa un errore.
 */
async function affected(q: PromiseLike<{ data: unknown[] | null; error: unknown }>) {
  const { data, error } = await q;
  if (error) return error;
  return data?.length ? null : { code: GONE };
}

/**
 * Cancella foto dal bucket (gli indirizzi web esterni vengono saltati).
 * false se non ci riesce: lo scrive in console, chi chiama decide se avvisare.
 */
async function removeFiles(paths: (string | null | undefined)[]) {
  const own = paths.filter((p): p is string => !!p && !isExternal(p));
  if (!own.length) return true;
  const { data, error } = await supabase.storage.from(BUCKET).remove(own);
  if (error || (data?.length ?? 0) < own.length) {
    console.warn('Foto non cancellate dal bucket:', own, error ?? data);
    return false;
  }
  return true;
}

/** disattiva il pulsante finché l'operazione non finisce (niente doppi invii) */
async function withBusy(btn: HTMLButtonElement, fn: () => Promise<unknown>) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    await fn();
  } finally {
    btn.disabled = false;
  }
}

// ---------- viste ----------
function show(view: 'login' | 'app') {
  $('[data-view="login"]').hidden = view !== 'login';
  $('[data-view="app"]').hidden = view !== 'app';
}

async function enter(email: string) {
  const { data: ok, error } = await supabase.rpc('is_admin');
  if (error || !ok) {
    if (error) console.error('is_admin()', error);
    await supabase.auth.signOut({ scope: 'local' });
    show('login');
    $('[data-login-error]').textContent = error
      ? `Impossibile verificare i permessi (is_admin): ${error.message}`
      : 'Questo account non è abilitato al pannello.';
    return;
  }
  $('[data-user]').textContent = email;
  show('app');
  await refresh();
}

/** torna al login e toglie i dati dalla pagina (uscita o sessione scaduta) */
function leave() {
  const dlg = $<HTMLDialogElement>('[data-dialog]');
  if (dlg.open) dlg.close();
  products = [];
  categories = [];
  stores = [];
  $('[data-plist]').replaceChildren();
  $('[data-clist]').replaceChildren();
  $('[data-slist]').replaceChildren();
  $('[data-user]').textContent = '';
  show('login');
}

function loginError(error: { code?: string; status?: number } | null) {
  if (!error || error.code === 'invalid_credentials' || (error.status === 400 && !error.code))
    return 'Email o password non corretti.';
  if (error.code === 'email_not_confirmed') return "L'email di questo account non è ancora confermata.";
  if (error.status === 429) return 'Troppi tentativi: aspetta qualche minuto e riprova.';
  return friendlyError(error);
}

// ---------- dati ----------
async function refresh() {
  const [c, p, s] = await Promise.all([
    supabase.from('categories').select('id, name, slug, position').order('position').order('name'),
    supabase
      .from('products')
      .select(PRODUCT_COLUMNS)
      .order('position')
      .order('name'),
    supabase.from('stores').select(STORE_COLUMNS).order('town').order('position').order('name'),
  ]);
  // i negozi vanno per conto loro: se la tabella manca, prodotti e categorie funzionano lo stesso
  stores = s.error ? [] : (s.data as Store[]);
  storesError = s.error ? friendlyError(s.error) : null;
  if (s.error) console.error('stores', s.error);
  renderStores();
  if (c.error || p.error) {
    toast(friendlyError(c.error ?? p.error), true);
    return;
  }
  categories = c.data as Category[];
  products = p.data as Product[];
  renderProducts();
  renderCategories();
}

const catName = (id: number | null) => categories.find((c) => c.id === id)?.name ?? 'Senza categoria';

// ---------- filtri (ricerca + due menu a tendina) ----------
type FilterKey = 'cat' | 'avail';
// cat: 'all' | id categoria | 'none' (senza categoria) — avail: 'all' | 'on' | 'off'
const filters: Record<FilterKey, string> = { cat: 'all', avail: 'all' };
let search = '';

const norm = (s: string) => stripAccents(s).toLowerCase().trim();

const hasCategory = (p: Product) => p.category_id != null && categories.some((c) => c.id === p.category_id);

const matchCat = (p: Product, v = filters.cat) =>
  v === 'all' ? true : v === 'none' ? !hasCategory(p) : p.category_id === Number(v);
const matchAvail = (p: Product, v = filters.avail) =>
  v === 'all' ? true : v === 'on' ? p.is_available : !p.is_available;
const matchSearch = (p: Product) =>
  !search || norm(p.name).includes(search) || norm(p.description ?? '').includes(search);

const matchesFilters = (p: Product) => matchCat(p) && matchAvail(p) && matchSearch(p);

/** voci di ogni menu: etichetta e quanti prodotti si vedrebbero scegliendola */
function filterOptions(key: FilterKey) {
  if (key === 'cat') {
    const base = products.filter((p) => matchAvail(p) && matchSearch(p));
    const opts = [{ value: 'all', label: 'Tutte', count: base.length }];
    for (const c of categories) opts.push({ value: String(c.id), label: c.name, count: base.filter((p) => matchCat(p, String(c.id))).length });
    if (products.some((p) => !hasCategory(p))) opts.push({ value: 'none', label: 'Senza categoria', count: base.filter((p) => !hasCategory(p)).length });
    return opts;
  }
  const base = products.filter((p) => matchCat(p) && matchSearch(p));
  return [
    { value: 'all', label: 'Tutti', count: base.length },
    { value: 'on', label: 'Disponibili', count: base.filter((p) => p.is_available).length },
    { value: 'off', label: 'Nascosti', count: base.filter((p) => !p.is_available).length },
  ];
}

function renderFilters() {
  for (const key of ['cat', 'avail'] as FilterKey[]) {
    const opts = filterOptions(key);
    // la categoria scelta non esiste più? torna a "tutte"
    if (!opts.some((o) => o.value === filters[key])) filters[key] = 'all';
    const current = opts.find((o) => o.value === filters[key])!;
    const active = filters[key] !== 'all';

    $(`[data-dd-group="${key}"]`).classList.toggle('active', active);
    $(`[data-dd-label="${key}"]`).textContent = current.label;
    $(`[data-dd-clear="${key}"]`).hidden = !active;

    const menu = $(`[data-dd-menu="${key}"]`);
    menu.replaceChildren();
    for (const o of opts) {
      const b = el('button', o.value === filters[key] ? 'sel' : '');
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(o.value === filters[key]));
      b.append(el('span', undefined, o.label), el('span', 'n', String(o.count)));
      b.addEventListener('click', () => {
        filters[key] = o.value;
        closeMenus();
        renderProducts();
        $<HTMLButtonElement>(`[data-dd="${key}"]`).focus();
      });
      menu.append(b);
    }
  }
}

function closeMenus() {
  document.querySelectorAll<HTMLElement>('[data-dd-menu]').forEach((m) => (m.hidden = true));
  document.querySelectorAll<HTMLElement>('[data-dd]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

function toggleMenu(key: FilterKey) {
  const menu = $(`[data-dd-menu="${key}"]`);
  const willOpen = menu.hidden;
  closeMenus();
  if (!willOpen) return;
  menu.hidden = false;
  $(`[data-dd="${key}"]`).setAttribute('aria-expanded', 'true');
  (menu.querySelector('.sel') as HTMLElement | null)?.focus();
}

// ---------- lista prodotti ----------
function renderProducts() {
  const list = $('[data-plist]');
  list.replaceChildren();
  renderFilters();

  const shown = products.filter(matchesFilters);
  const filtering = filters.cat !== 'all' || filters.avail !== 'all' || !!search;
  $('[data-pcount]').textContent = filtering ? `(${shown.length} di ${products.length})` : `(${products.length})`;

  if (!products.length) {
    list.append(el('li', 'empty', 'Nessun prodotto. Tocca "Nuovo prodotto" per aggiungere il primo.'));
    return;
  }
  if (!shown.length) {
    list.append(el('li', 'empty', 'Nessun prodotto con questi filtri.'));
    return;
  }

  for (const p of shown) {
    const li = el('li', p.is_available ? '' : 'off');

    const src = imageUrl(p.image_path);
    if (src) {
      const img = el('img', 'thumb');
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      li.append(img);
    } else {
      li.append(el('div', 'thumb'));
    }

    const info = el('div', 'pinfo');
    info.append(el('span', 'pname', p.name));
    info.append(el('span', 'pmeta', catName(p.category_id)));
    li.append(info);

    const actions = el('div', 'pactions');

    const sw = el('label', 'switch-label');
    const cb = el('input', 'switch');
    cb.type = 'checkbox';
    cb.checked = p.is_available;
    cb.setAttribute('aria-label', `Disponibile: ${p.name}`);
    cb.addEventListener('change', () => toggleAvailable(p, cb));
    sw.append(cb, document.createTextNode('Disponibile'));

    const edit = el('button', 'btn btn-small btn-outline', 'Modifica');
    edit.type = 'button';
    edit.addEventListener('click', () => openForm(p));

    const del = el('button', 'btn btn-small btn-danger', 'Elimina');
    del.type = 'button';
    del.addEventListener('click', () => removeProduct(p));

    actions.append(sw, edit, del);
    li.append(actions);
    list.append(li);
  }
}

async function toggleAvailable(p: Product, cb: HTMLInputElement) {
  cb.disabled = true;
  const err = await affected(
    supabase.from('products').update({ is_available: cb.checked }).eq('id', p.id).select('id'),
  );
  cb.disabled = false;
  if (err) {
    cb.checked = !cb.checked;
    return fail(err);
  }
  p.is_available = cb.checked;
  // ridisegna: con un filtro di disponibilità attivo, il prodotto esce dalla lista
  renderProducts();
  toast(p.is_available ? `"${p.name}" ora è visibile sul sito` : `"${p.name}" nascosto dal sito`);
}

async function removeProduct(p: Product) {
  if (!confirm(`Eliminare "${p.name}"?\nL'operazione non si può annullare. Se vuoi solo nasconderlo, spegni "Disponibile".`)) return;
  const err = await affected(supabase.from('products').delete().eq('id', p.id).select('id'));
  if (err) return fail(err);
  const photoGone = await removeFiles([p.image_path]);
  if (photoGone) toast(`"${p.name}" eliminato`);
  else toast(`"${p.name}" eliminato, ma la sua foto non è stata cancellata dallo spazio file.`, true);
  await refresh();
}

// ---------- scheda prodotto ----------
const form = () => $<HTMLFormElement>('[data-pform]');
const field = <T extends HTMLElement = HTMLInputElement>(name: string) => form().elements.namedItem(name) as unknown as T;

function setPreview(src: string | null) {
  const box = $('[data-preview]');
  const label = box.querySelector('.ph-label') as HTMLElement;
  box.style.backgroundImage = src ? `url("${src}")` : '';
  label.hidden = !!src;
  $('[data-remove-photo]').hidden = !src;
}

type FieldName = 'name' | 'slug' | 'category_id';

/** segna il campo come sbagliato, con il messaggio subito sotto, e ci porta il cursore */
function fieldError(name: FieldName, msg: string, focus = true) {
  clearFieldErrors();
  const input = field<HTMLInputElement | HTMLSelectElement>(name);
  const id = `err-${name}`;
  const p = el('p', 'field-error', msg);
  p.id = id;
  input.after(p);
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', id);
  if (!focus) return;
  input.scrollIntoView({ block: 'center', behavior: 'smooth' });
  input.focus({ preventScroll: true });
}

/** appena si corregge il campo, il suo errore sparisce */
function clearFieldErrorOn(target: EventTarget | null) {
  const input = target as HTMLElement | null;
  if (!input?.hasAttribute('aria-invalid')) return;
  const id = input.getAttribute('aria-describedby');
  if (id) document.getElementById(id)?.remove();
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
}

function clearFieldErrors() {
  form().querySelectorAll('.field-error').forEach((e) => e.remove());
  form().querySelectorAll('[aria-invalid]').forEach((e) => {
    e.removeAttribute('aria-invalid');
    e.removeAttribute('aria-describedby');
  });
}

function openForm(p: Product | null) {
  if (saving) return;
  editing = p;
  newPhoto = null;
  removePhoto = false;
  slugTouched = !!p;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;

  const f = form();
  f.reset();
  $('[data-ftitle]').textContent = p ? 'Modifica prodotto' : 'Nuovo prodotto';
  $('[data-ferror]').textContent = '';
  clearFieldErrors();

  // la categoria va scelta ogni volta: nessuna proposta automatica
  const sel = $<HTMLSelectElement>('[data-catselect]');
  const placeholder = new Option('— Scegli una categoria —', '');
  placeholder.disabled = true;
  sel.replaceChildren(placeholder);
  for (const c of categories) sel.append(new Option(c.name, String(c.id)));

  field('name').value = p?.name ?? '';
  field('slug').value = p?.slug ?? '';
  // un prodotto la cui categoria è stata eliminata deve sceglierne un'altra
  const current = categories.find((c) => c.id === p?.category_id);
  if (current) sel.value = String(current.id);
  else sel.selectedIndex = 0;
  field<HTMLTextAreaElement>('description').value = p?.description ?? '';
  field('position').value = String(p?.position ?? (products.length ? Math.max(...products.map((x) => x.position)) + 1 : 0));
  field('is_available').checked = p?.is_available ?? true;
  setPreview(imageUrl(p?.image_path ?? null));

  $<HTMLDialogElement>('[data-dialog]').showModal();
  field('name').focus();
  // senza categorie non si può salvare: meglio dirlo subito
  if (!categories.length) fieldError('category_id', NO_CATEGORIES, false);
}

function closeForm() {
  if (saving) return;
  $<HTMLDialogElement>('[data-dialog]').close();
}

/** durante il salvataggio la scheda resta aperta: Salva e Annulla disattivati */
function setSaving(on: boolean) {
  saving = on;
  const saveBtn = $<HTMLButtonElement>('[data-save]');
  saveBtn.disabled = on;
  saveBtn.textContent = on ? 'Salvataggio…' : 'Salva';
  document.querySelectorAll<HTMLButtonElement>('[data-cancel]').forEach((b) => (b.disabled = on));
}

async function saveForm(ev: SubmitEvent) {
  ev.preventDefault();
  if (saving) return;
  // copie dello stato: da qui in poi ci sono attese (foto, rete) e la scheda
  // non deve poter cambiare prodotto a metà salvataggio
  const target = editing;
  const photo = newPhoto;
  const dropPhoto = removePhoto;

  const errBox = $('[data-ferror]');
  errBox.textContent = '';

  const name = field('name').value.trim();
  const slug = slugify(field('slug').value || name);
  const catVal = field<HTMLSelectElement>('category_id').value;
  // errori di compilazione: sul campo; quelli di salvataggio (rete, slug già usato…) in errBox
  clearFieldErrors();
  if (!name) return fieldError('name', 'Scrivi il nome del prodotto.');
  if (!slug) return fieldError('slug', 'Usa almeno una lettera o un numero.');
  if (!catVal) return fieldError('category_id', categories.length ? 'Scegli una categoria.' : NO_CATEGORIES);

  const payload: Partial<Product> = {
    name,
    slug,
    category_id: Number(catVal),
    description: field<HTMLTextAreaElement>('description').value.trim() || null,
    position: parseInt(field('position').value, 10) || 0,
    is_available: field('is_available').checked,
  };

  setSaving(true);

  let uploaded: string | null = null;
  const oldPath = target?.image_path ?? null;
  try {
    if (photo) {
      const { blob, ext, type } = await photo;
      uploaded = `${crypto.randomUUID()}.${ext}`;
      const up = await supabase.storage.from(BUCKET).upload(uploaded, blob, { contentType: type, upsert: false });
      if (up.error) throw up.error;
      payload.image_path = uploaded;
    } else if (dropPhoto) {
      payload.image_path = null;
    }

    const err = target
      ? await affected(supabase.from('products').update(payload).eq('id', target.id).select('id'))
      : (await supabase.from('products').insert(payload)).error;
    if (err) throw err;

    // la vecchia foto non serve più (se non si cancella resta solo in console:
    // il prodotto è comunque salvato)
    if (oldPath && (uploaded || dropPhoto)) await removeFiles([oldPath]);

    setSaving(false);
    closeForm();
    toast(target ? 'Prodotto aggiornato' : 'Prodotto aggiunto');
    await refresh();
  } catch (e) {
    if (uploaded) await removeFiles([uploaded]);
    // slug già usato da un altro prodotto: l'errore va sul campo slug
    if ((e as { code?: string })?.code === '23505')
      fieldError('slug', 'Esiste già un prodotto con questo indirizzo: cambialo (es. aggiungi "-2").');
    else errBox.textContent = friendlyError(e);
    if (isGone(e)) void refresh();
  } finally {
    setSaving(false);
  }
}

// ---------- categorie ----------
function renderCategories() {
  const list = $('[data-clist]');
  list.replaceChildren();
  if (!categories.length) {
    list.append(el('li', 'empty', 'Nessuna categoria. Aggiungine una, per esempio "Freschi".'));
    return;
  }
  for (const c of categories) {
    const li = el('li');

    // il nome non si cambia: lo slug (l'ancora #cat-… su /prodotti) resta fisso.
    // Per un nome diverso si crea una nuova categoria.
    const nameEl = el('span', 'cname', c.name);

    const posL = el('label', 'cpos', 'Ordine');
    const pos = el('input');
    pos.type = 'number';
    pos.step = '1';
    pos.value = String(c.position);
    posL.append(pos);

    const save = el('button', 'btn btn-small btn-outline', 'Salva ordine');
    save.type = 'button';
    save.addEventListener('click', () =>
      withBusy(save, async () => {
        const err = await affected(
          supabase
            .from('categories')
            .update({ position: parseInt(pos.value, 10) || 0 })
            .eq('id', c.id)
            .select('id'),
        );
        if (err) return fail(err);
        toast('Ordine salvato');
        await refresh();
      }),
    );

    const used = products.filter((p) => p.category_id === c.id).length;
    const del = el('button', 'btn btn-small btn-danger', 'Elimina');
    del.type = 'button';
    del.addEventListener('click', () =>
      withBusy(del, async () => {
        const msg =
          used === 1
            ? `Eliminare "${c.name}"? Il suo prodotto resterà, ma senza categoria.`
            : used
              ? `Eliminare "${c.name}"? I suoi ${used} prodotti resteranno, ma senza categoria.`
              : `Eliminare "${c.name}"?`;
        if (!confirm(msg)) return;
        const err = await affected(supabase.from('categories').delete().eq('id', c.id).select('id'));
        if (err) return fail(err);
        toast('Categoria eliminata');
        await refresh();
      }),
    );

    li.append(nameEl, posL, save, del);
    list.append(li);
  }
}

const NO_CATEGORIES = 'Prima crea almeno una categoria nella scheda "Categorie".';
const CAT_SLUG_ERROR = 'Il nome della categoria deve contenere almeno una lettera o un numero.';

async function addCategory(ev: SubmitEvent) {
  ev.preventDefault();
  const f = ev.currentTarget as HTMLFormElement;
  const btn = f.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await withBusy(btn, async () => {
    const input = f.elements.namedItem('name') as HTMLInputElement;
    const n = input.value.trim();
    if (!n) return;
    const slug = slugify(n);
    if (!slug) return toast(CAT_SLUG_ERROR, true);
    const position = categories.length ? Math.max(...categories.map((c) => c.position)) + 1 : 0;
    const { error } = await supabase.from('categories').insert({ name: n, slug, position });
    if (error) return toast(friendlyError(error), true);
    input.value = '';
    toast('Categoria aggiunta');
    await refresh();
  });
}

// ---------- negozi ----------
function renderStores() {
  const list = $('[data-slist]');
  list.replaceChildren();
  $('[data-scount]').textContent = storesError ? '' : `(${stores.length})`;
  if (storesError) {
    list.append(el('li', 'empty', storesError));
    return;
  }
  if (!stores.length) {
    list.append(el('li', 'empty', 'Nessun negozio. Aggiungi il primo con il modulo qui sopra.'));
    return;
  }
  for (const s of stores) {
    const li = el('li', s.is_visible ? '' : 'off');

    const input = (label: string, value: string, attrs: Partial<HTMLInputElement> = {}) => {
      const l = el('label', undefined, label);
      const i = el('input');
      i.value = value;
      Object.assign(i, attrs);
      l.append(i);
      li.append(l);
      return i;
    };
    const name = input('Nome *', s.name, { maxLength: 120 });
    const address = input('Indirizzo', s.address ?? '', { maxLength: 160 });
    const town = input('Paese *', s.town, { maxLength: 80 });
    const pos = input('Ordine', String(s.position), { type: 'number', step: '1' });

    const actions = el('div', 'sactions');
    const map = el('a', 'map', 'Vedi sulla mappa');
    map.href = mapUrl(s);
    map.target = '_blank';
    map.rel = 'noopener';

    const sw = el('label', 'switch-label');
    const cb = el('input', 'switch');
    cb.type = 'checkbox';
    cb.checked = s.is_visible;
    cb.setAttribute('aria-label', `Visibile sul sito: ${s.name}`);
    cb.addEventListener('change', async () => {
      cb.disabled = true;
      const err = await affected(supabase.from('stores').update({ is_visible: cb.checked }).eq('id', s.id).select('id'));
      cb.disabled = false;
      if (err) {
        cb.checked = !cb.checked;
        return fail(err);
      }
      s.is_visible = cb.checked;
      li.classList.toggle('off', !s.is_visible);
      toast(s.is_visible ? `"${s.name}" ora è visibile sul sito` : `"${s.name}" nascosto dal sito`);
    });
    sw.append(cb, document.createTextNode('Visibile'));

    const save = el('button', 'btn btn-small btn-outline', 'Salva');
    save.type = 'button';
    save.addEventListener('click', () =>
      withBusy(save, async () => {
        const n = name.value.trim();
        const tw = town.value.trim();
        if (!n || !tw) return toast('Nome e paese sono obbligatori.', true);
        const err = await affected(
          supabase
            .from('stores')
            .update({ name: n, address: address.value.trim() || null, town: tw, position: parseInt(pos.value, 10) || 0 })
            .eq('id', s.id)
            .select('id'),
        );
        if (err) return fail(err);
        toast('Negozio salvato');
        await refresh();
      }),
    );

    const del = el('button', 'btn btn-small btn-danger', 'Elimina');
    del.type = 'button';
    del.addEventListener('click', () =>
      withBusy(del, async () => {
        if (!confirm(`Eliminare "${s.name}"?\nSe vuoi solo toglierlo dal sito per un po', spegni "Visibile".`)) return;
        const err = await affected(supabase.from('stores').delete().eq('id', s.id).select('id'));
        if (err) return fail(err);
        toast('Negozio eliminato');
        await refresh();
      }),
    );

    actions.append(map, sw, save, del);
    li.append(actions);
    list.append(li);
  }
}

async function addStore(ev: SubmitEvent) {
  ev.preventDefault();
  const f = ev.currentTarget as HTMLFormElement;
  const btn = f.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await withBusy(btn, async () => {
    const get = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
    const name = get('name');
    const town = get('town');
    if (!name || !town) return toast('Nome e paese sono obbligatori.', true);
    const position = stores.length ? Math.max(...stores.map((s) => s.position)) + 1 : 0;
    const { error } = await supabase.from('stores').insert({ name, address: get('address') || null, town, position });
    if (error) return toast(friendlyError(error), true);
    f.reset();
    toast('Negozio aggiunto');
    await refresh();
  });
}

// ---------- avvio ----------
export async function initAdmin() {
  // accesso
  $<HTMLFormElement>('[data-login]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget as HTMLFormElement;
    const btn = f.querySelector('button')!;
    const errBox = $('[data-login-error]');
    errBox.textContent = '';
    const email = (f.elements.namedItem('email') as HTMLInputElement).value.trim();
    const password = (f.elements.namedItem('password') as HTMLInputElement).value;
    // attivo di nuovo solo a ingresso finito: niente doppi accessi
    await withBusy(btn, async () => {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.user) {
        errBox.textContent = loginError(error);
        return;
      }
      f.reset();
      await enter(data.user.email ?? email);
    });
  });

  $('[data-logout]').addEventListener('click', async () => {
    // 'local': esce solo da questo dispositivo, e la sessione salvata viene
    // tolta anche senza rete ('global', il default, la lascerebbe lì)
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) console.warn('signOut', error);
    leave();
  });

  // schede
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((tab) =>
    tab.addEventListener('click', () => {
      document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((t) =>
        t.setAttribute('aria-selected', String(t === tab)),
      );
      document.querySelectorAll<HTMLElement>('[data-panel]').forEach((p) => {
        p.hidden = p.dataset.panel !== tab.dataset.tab;
      });
    }),
  );

  // filtri
  $<HTMLInputElement>('[data-fsearch]').addEventListener('input', (ev) => {
    search = norm((ev.currentTarget as HTMLInputElement).value);
    renderProducts();
  });
  for (const key of ['cat', 'avail'] as FilterKey[]) {
    $(`[data-dd="${key}"]`).addEventListener('click', () => toggleMenu(key));
    $(`[data-dd-clear="${key}"]`).addEventListener('click', () => {
      filters[key] = 'all';
      closeMenus();
      renderProducts();
      $<HTMLButtonElement>(`[data-dd="${key}"]`).focus();
    });
    // frecce su/giù per muoversi nel menu, Esc per chiuderlo
    $(`[data-dd-menu="${key}"]`).addEventListener('keydown', (ev) => {
      const items = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      if (ev.key === 'Escape') { closeMenus(); $<HTMLButtonElement>(`[data-dd="${key}"]`).focus(); }
    });
  }
  // clic fuori da un menu: si chiude
  document.addEventListener('click', (ev) => {
    if (!(ev.target as HTMLElement).closest('[data-dd-group]')) closeMenus();
  });

  // prodotti
  $('[data-new]').addEventListener('click', () => openForm(null));
  form().addEventListener('submit', saveForm);
  form().addEventListener('input', (ev) => clearFieldErrorOn(ev.target));
  form().addEventListener('change', (ev) => clearFieldErrorOn(ev.target));
  document.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', closeForm));
  // Esc chiude il <dialog> da solo: durante il salvataggio no
  $('[data-dialog]').addEventListener('cancel', (ev) => {
    if (saving) ev.preventDefault();
  });
  field('name').addEventListener('input', () => {
    if (!slugTouched) field('slug').value = slugify(field('name').value);
  });
  field('slug').addEventListener('input', () => (slugTouched = true));

  $<HTMLInputElement>('[data-file]').addEventListener('change', (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      input.value = '';
      return toast('Scegli un file immagine', true);
    }
    // la foto si prepara subito: un formato che il browser non sa leggere
    // si scopre adesso, non al momento di salvare
    const job = resizeImage(file);
    newPhoto = job;
    removePhoto = false;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    setPreview(previewUrl);
    job.catch((e) => {
      if (newPhoto !== job) return; // nel frattempo è stata scelta un'altra foto
      newPhoto = null;
      input.value = '';
      setPreview(imageUrl(editing?.image_path ?? null));
      toast(friendlyError(e), true);
    });
  });
  $('[data-remove-photo]').addEventListener('click', () => {
    newPhoto = null;
    removePhoto = true;
    $<HTMLInputElement>('[data-file]').value = '';
    setPreview(null);
  });

  // categorie
  $<HTMLFormElement>('[data-cat-add]').addEventListener('submit', addCategory);

  // negozi
  $<HTMLFormElement>('[data-store-add]').addEventListener('submit', addStore);

  // sessione già aperta?
  const { data, error } = await supabase.auth.getSession();
  if (error) console.warn('getSession', error);
  if (data.session?.user) await enter(data.session.user.email ?? '');
  else show('login');

  // anche quando la sessione scade da sola: chiude la scheda e toglie i dati
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') leave();
  });
}
