/**
 * Scena iniziale, in due modi (come fa Apple sulle sue pagine prodotto):
 *
 * - Computer (mouse/trackpad): video guidato dallo scroll. Ogni clip è una
 *   cartella di fotogrammi in public/frames/<dir>/NN.webp; `start`/`end` dicono
 *   in quale parte dello scroll (0 → 1) la clip avanza, nelle FADES due clip
 *   consecutive si sfumano una nell'altra. Il fotogramma segue lo scroll
 *   direttamente, senza ritardi.
 * - Telefoni e tablet (touch): con l'inerzia del dito il video legato allo
 *   scroll correrebbe troppo, quindi la scena è un video normale
 *   (public/video/scena.mp4) che parte da solo alla sua velocità reale.
 *   Le frasi compaiono a tempo grazie a FILM_MAP.
 *
 * Per sostituire una clip si rigenerano fotogrammi e video (vedi README) e si
 * incrementa ASSETS_V: fotogrammi e video sono in cache per un anno
 * (netlify.toml), senza una versione nuova chi è già passato dal sito vedrebbe
 * quelli vecchi.
 */

const ASSETS_V = 1;

type Clip = {
  dir: string;
  count: number;
  start: number;
  end: number;
  imgs: HTMLImageElement[];
  ok: boolean[];
};

const CLIPS: Clip[] = [
  { dir: 'latte', count: 95, start: 0, end: 0.30, imgs: [], ok: [] },
  { dir: 'cagliata', count: 95, start: 0.33, end: 0.55, imgs: [], ok: [] },
  { dir: 'forma', count: 95, start: 0.58, end: 1.0, imgs: [], ok: [] },
];

/** intervalli di scroll in cui la clip i sfuma nella clip i+1 */
const FADES: [number, number][] = [
  [0.28, 0.34],
  [0.53, 0.59],
];

const FILM_SRC = `/video/scena.mp4?v=${ASSETS_V}`;
const FILM_POSTER = `/frames/latte/01.webp?v=${ASSETS_V}`;
/** velocità del video su telefoni e tablet (1 = velocità reale, 1.25 = un quarto più veloce) */
const FILM_SPEED = 1.25;

/**
 * Tempo del video (s) → punto della scena (0 → 1), così le frasi compaiono sulla
 * clip giusta come nella versione a scroll. Il video è il montaggio delle tre
 * clip (7,93 s l'una) con dissolvenze di 1 s: la prima va da 6,93 a 7,93 s, la
 * seconda da 13,86 a 14,86 s, e corrispondono alle FADES.
 */
const FILM_MAP: [number, number][] = [
  [0, 0],
  [6.93, 0.28],
  [7.93, 0.34],
  [13.86, 0.53],
  [14.86, 0.59],
  [21.79, 1],
];

const frameUrl = (c: Clip, i: number) =>
  `/frames/${c.dir}/${String(i + 1).padStart(2, '0')}.webp?v=${ASSETS_V}`;

/** "risparmio dati": un fotogramma su due (nearest() riempie i buchi) */
const lightMode = () =>
  !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

/** stessa condizione della media query in Hero.astro */
const TOUCH = '(hover: none) and (pointer: coarse)';

export function initHero() {
  const hero = document.querySelector<HTMLElement>('.hero');
  if (!hero) return;
  if (window.matchMedia(TOUCH).matches) initFilm(hero);
  else initScroll(hero);
}

/* ------------------------------------------------------------------ */
/* Telefoni e tablet: video che parte da solo                           */
/* ------------------------------------------------------------------ */

function initFilm(hero: HTMLElement) {
  const video = hero.querySelector<HTMLVideoElement>('.film');
  if (!video) return;

  hero.querySelector<HTMLCanvasElement>('.seq')?.remove();
  video.poster = FILM_POSTER;
  video.src = FILM_SRC;
  video.defaultPlaybackRate = FILM_SPEED;
  video.playbackRate = FILM_SPEED;
  video.hidden = false;

  let lastP = '';
  const setP = (p: number) => {
    const ps = p.toFixed(4);
    if (ps !== lastP) {
      lastP = ps;
      hero.style.setProperty('--p', ps);
    }
  };
  const toP = (t: number) => {
    for (let i = 1; i < FILM_MAP.length; i++) {
      const [t1, p1] = FILM_MAP[i];
      if (t <= t1) {
        const [t0, p0] = FILM_MAP[i - 1];
        return p0 + ((t - t0) / (t1 - t0)) * (p1 - p0);
      }
    }
    return 1;
  };

  // le frasi seguono il video solo mentre va: fermo, non serve ricalcolare
  let raf = 0;
  const tick = () => {
    setP(toP(video.currentTime));
    raf = video.paused || video.ended ? 0 : requestAnimationFrame(tick);
  };
  const startTick = () => {
    if (!raf) raf = requestAnimationFrame(tick);
  };

  let visible = true;
  const play = () => {
    if (visible && !video.ended) video.play().catch(() => {});
  };

  video.addEventListener('play', startTick);
  video.addEventListener('pause', tick);
  video.addEventListener('ended', () => setP(1));

  // In "Risparmio energetico" iOS blocca l'avvio automatico dei video: in quel
  // caso parte al primo tocco sulla pagina (un tocco permette di avviarlo).
  const onTouch = () => play();
  document.addEventListener('touchend', onTouch, { passive: true });
  document.addEventListener('click', onTouch);
  video.addEventListener('playing', () => {
    document.removeEventListener('touchend', onTouch);
    document.removeEventListener('click', onTouch);
  }, { once: true });

  // parte all'apertura; fuori dallo schermo si ferma (batteria e dati), rientrando riprende
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) play();
      else video.pause();
    }, { threshold: 0.25 }).observe(hero);
  } else {
    play();
  }
}

/* ------------------------------------------------------------------ */
/* Computer: fotogrammi guidati dallo scroll                            */
/* ------------------------------------------------------------------ */

function initScroll(hero: HTMLElement) {
  const canvas = hero.querySelector<HTMLCanvasElement>('.seq');
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;

  // stesso colore dello sfondo CSS del hero (--hero-bg in Hero.astro)
  const BG = getComputedStyle(hero).getPropertyValue('--hero-bg').trim() || '#0E0C09';

  let p = 0;
  let lastKey = '';
  let lastP = '';
  let queued = false;

  // --- caricamento fotogrammi: prima il primo di ogni clip (così ogni clip ha
  // subito un'immagine), poi una clip alla volta, nell'ordine dello scroll.
  // Chi non scorre non scarica subito tutte e tre le clip.
  const step = lightMode() ? 2 : 1;
  const load = (c: Clip, i: number) =>
    new Promise<void>((resolve) => {
      if (c.imgs[i]) return resolve();
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => {
        c.ok[i] = true;
        schedule();
        resolve();
      };
      // un fotogramma mancante non blocca niente: nearest() usa il più vicino
      im.onerror = () => resolve();
      im.src = frameUrl(c, i);
      c.imgs[i] = im;
    });
  const loadClip = (c: Clip) => {
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < c.count; i += step) jobs.push(load(c, i));
    if ((c.count - 1) % step) jobs.push(load(c, c.count - 1)); // sempre l'ultimo
    return Promise.all(jobs);
  };
  void (async () => {
    await Promise.all(CLIPS.map((c) => load(c, 0)));
    for (const c of CLIPS) await loadClip(c);
  })();

  // fotogramma caricato più vicino a quello voluto
  const nearest = (c: Clip) => {
    const t = Math.min(1, Math.max(0, (p - c.start) / (c.end - c.start)));
    const want = Math.round(t * (c.count - 1));
    for (let d = 0; d < c.count; d++) {
      if (want - d >= 0 && c.ok[want - d]) return want - d;
      if (want + d < c.count && c.ok[want + d]) return want + d;
    }
    return -1;
  };

  const cover = (im: HTMLImageElement, W: number, H: number) => {
    const s = Math.max(W / im.naturalWidth, H / im.naturalHeight);
    const w = im.naturalWidth * s;
    const h = im.naturalHeight * s;
    ctx.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
  };

  const draw = () => {
    // dimensione reale del canvas (nitido anche su schermi retina)
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
      lastKey = '';
    }

    let base = CLIPS.length - 1;
    let over = -1;
    let t = 0;
    for (let i = 0; i < FADES.length; i++) {
      const [a, b] = FADES[i];
      if (p < a) { base = i; break; }
      if (p < b) { base = i; over = i + 1; t = (p - a) / (b - a); break; }
    }
    const fa = nearest(CLIPS[base]);
    const fb = over >= 0 ? nearest(CLIPS[over]) : -1;

    const key = `${cw}x${ch}|${base}:${fa}|${over}:${fb}|${t.toFixed(2)}`;
    if (key === lastKey) return;
    lastKey = key;

    ctx.globalAlpha = 1;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, cw, ch);
    if (fa >= 0) cover(CLIPS[base].imgs[fa], cw, ch);
    if (fb >= 0) {
      ctx.globalAlpha = fa >= 0 ? t : 1;
      cover(CLIPS[over].imgs[fb], cw, ch);
      ctx.globalAlpha = 1;
    }
  };

  const update = () => {
    queued = false;
    const r = hero.getBoundingClientRect();
    const range = Math.max(1, hero.offsetHeight - window.innerHeight);
    p = Math.min(1, Math.max(0, -r.top / range));
    const ps = p.toFixed(4);
    if (ps !== lastP) {
      lastP = ps;
      hero.style.setProperty('--p', ps);
    }
    draw();
  };

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  }

  // fuori dallo schermo il hero non cambia: lo scroll non lo ricalcola.
  // Quando esce viene comunque aggiornato un'ultima volta (p arriva a 0 o 1).
  let visible = true;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      schedule();
    }).observe(hero);
  }
  window.addEventListener('scroll', () => visible && schedule(), { passive: true });
  window.addEventListener('resize', schedule);
  update();
}
