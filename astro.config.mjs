// @ts-check
import { defineConfig, envField } from 'astro/config';

export default defineConfig({
  devToolbar: {
    enabled: false,
  },
  // in sviluppo; su Netlify il 301 vero lo fa netlify.toml
  redirects: {
    '/products': '/prodotti',
  },
  env: {
    // controllate alla build: se mancano su Netlify il deploy fallisce
    // invece di pubblicare un catalogo bloccato su "Caricamento…"
    schema: {
      PUBLIC_SUPABASE_URL: envField.string({ context: 'client', access: 'public', url: true }),
      PUBLIC_SUPABASE_KEY: envField.string({ context: 'client', access: 'public', min: 1 }),
    },
  },
});
