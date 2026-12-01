# Etichette dei formaggi

Etichette frontali rotonde, 100 mm di diametro, in vettoriale.

| File | Uso |
| --- | --- |
| `caciotta.pdf`, `allevo.pdf`, `asiago.pdf` | da portare in tipografia (vettoriali, testi già convertiti in tracciati) |
| `caciotta.svg`, `allevo.svg`, `asiago.svg` | stesse etichette, modificabili con Illustrator, Inkscape, Affinity |
| `anteprima.png` | le tre affiancate |
| `logo.svg` | logo La Riviera in vettoriale (verde scuro) |
| `genera.py` | script che rigenera gli SVG |

## Cambiare testi o colori

Nomi, sottotitoli e colori sono nella lista `PRODOTTI` in `genera.py`. Dopo averli cambiati:

```sh
npm install                 # serve per i font (Cormorant Garamond, Source Sans 3)
pip install fonttools brotli
python3 etichette/genera.py
```

Il PDF si rifà aprendo l'SVG in un programma di grafica (o chiedendo a Claude).

## Prima di stampare

- I colori sono in RGB. Chiedi alla tipografia di convertirli in CMYK (o Pantone) e di farti vedere una prova di stampa.
- Chiedi se serve abbondanza (margine oltre il taglio) e di che misura.
- **Asiago** è un formaggio DOP: il nome si può usare solo con la certificazione del Consorzio, e in etichetta vanno il marchio DOP e quello del Consorzio. Anche "Allevo" richiama l'Asiago d'allevo: da verificare.
- Le informazioni obbligatorie (ingredienti, allergeni, lotto, scadenza, peso, sede, bollo sanitario CE) vanno sull'etichetta a parte.
