"""Genera le etichette frontali dei formaggi in SVG vettoriale.

Uso (dalla cartella del progetto, dopo `npm install`):
    pip install fonttools brotli
    python3 etichette/genera.py

Per cambiare nomi, sottotitoli o colori modifica la lista PRODOTTI qui sotto.
I testi vengono convertiti in tracciati: i file non dipendono dai font installati.
"""
import math
import re
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

QUI = Path(__file__).parent
FONTS = QUI.parent / 'node_modules' / '@fontsource'

# colori del sito (src/styles/global.css)
CALCE = '#FAF7F0'
VERDE_SCURO = '#182D1F'
VERDE = '#24402C'
PAGLIA = '#E3D3A4'

PRODOTTI = [
    # file, nome, sottotitolo, colore anello/campi, colore del nome
    ('caciotta', 'Caciotta', 'Formaggio fresco · latte vaccino', '#C29A45', '#8E6A1F'),
    ('allevo', 'Allevo', 'Formaggio stagionato · latte vaccino', '#A9532F', '#963F1E'),
    ('asiago', 'Asiago', 'Formaggio di latte vaccino', '#46627F', '#344D68'),
]


class Testo:
    """Converte una riga di testo in un tracciato SVG con spaziatura tra le lettere."""

    def __init__(self, file):
        self.font = TTFont(file)
        self.glifi = self.font.getGlyphSet()
        self.cmap = self.font.getBestCmap()
        self.upm = self.font['head'].unitsPerEm

    def larghezza(self, testo, size, spazio=0.0):
        tot = 0
        for ch in testo:
            tot += self.glifi[self.cmap[ord(ch)]].width
        return tot * size / self.upm + spazio * size * (len(testo) - 1)

    def tracciato(self, testo, size, cx, baseline, spazio=0.0):
        s = size / self.upm
        x = cx - self.larghezza(testo, size, spazio) / 2
        pen = SVGPathPen(self.glifi)
        for ch in testo:
            nome = self.cmap[ord(ch)]
            tp = TransformPen(pen, (s, 0, 0, -s, x, baseline))
            self.glifi[nome].draw(tp)
            x += self.glifi[nome].width * s + spazio * size
        return pen.getCommands()


def logo(x, y, w):
    svg = (QUI / 'logo.svg').read_text()
    vw, vh = map(float, re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', svg).groups())
    d = re.search(r' d="([^"]+)"', svg).group(1)
    s = w / vw
    return f'<path transform="translate({x:.1f} {y:.1f}) scale({s:.5f})" fill="{VERDE_SCURO}" fill-rule="evenodd" d="{d}"/>', vh * s


def spiga(colore):
    """Spiga di grano, disegnata verticale con la base in (0,0) e la punta verso l'alto."""
    parti = [f'<path d="M0 0 C 1 -50 2 -100 1 -150" fill="none" stroke="{colore}" stroke-width="3" stroke-linecap="round"/>']
    for i in range(7):
        y = -62 - i * 13
        k = 1 - i * 0.06
        for lato in (-1, 1):
            # chicco a goccia attaccato allo stelo, inclinato verso l'esterno
            parti.append(
                f'<path transform="translate({lato * 1.5:.1f} {y:.1f}) rotate({lato * 32}) scale({k:.2f})" '
                f'd="M0 0 C -5.5 -5 -5.5 -15 0 -21 C 5.5 -15 5.5 -5 0 0 Z" fill="{colore}"/>'
            )
            # resta
            parti.append(
                f'<path transform="translate({lato * 1.5:.1f} {y:.1f}) rotate({lato * 32})" d="M0 {-21 * k:.1f} L0 {-21 * k - 20:.1f}" '
                f'stroke="{colore}" stroke-width="1.3" stroke-linecap="round"/>'
            )
    parti.append(f'<path transform="translate(1 -150)" d="M0 0 C -5 -5 -5 -15 0 -21 C 5 -15 5 -5 0 0 Z" fill="{colore}"/>')
    parti.append(f'<path d="M1 -171 L1 -192" stroke="{colore}" stroke-width="1.3" stroke-linecap="round"/>')
    return ''.join(parti)


def campi(colore):
    """Colline e campi arati in basso, ritagliati dentro il cerchio."""
    p = []
    p.append(f'<path d="M0 700 Q 240 628 540 664 Q 790 694 1000 628 L1000 1000 L0 1000 Z" fill="{PAGLIA}"/>')
    p.append(f'<path d="M0 736 Q 320 650 640 724 Q 830 768 1000 724 L1000 1000 L0 1000 Z" fill="{VERDE}"/>')
    for i in range(1, 5):
        p.append(
            f'<path d="M0 {736 + i * 20} Q 320 {662 + i * 26} 640 {738 + i * 24} Q 830 {782 + i * 22} 1000 {740 + i * 26}" '
            f'fill="none" stroke="{CALCE}" stroke-opacity=".2" stroke-width="4"/>'
        )
    # campo arato: solchi che convergono verso un punto di fuga a destra
    bordo = 'M0 836 Q 430 728 1000 790 L1000 1000 L0 1000 Z'
    p.append(f'<clipPath id="campo"><path d="{bordo}"/></clipPath>')
    p.append(f'<path d="{bordo}" fill="{colore}"/>')
    fx, fy = 1060, 760
    p.append('<g clip-path="url(#campo)">')
    for i in range(10):
        a1 = math.radians(177.5 - i * 4.6)
        a2 = math.radians(177.5 - i * 4.6 - 1.0 - i * 0.22)
        r = 1400
        x1, y1 = fx + r * math.cos(a1), fy + r * math.sin(a1)
        x2, y2 = fx + r * math.cos(a2), fy + r * math.sin(a2)
        p.append(f'<path d="M{fx} {fy} L{x1:.1f} {y1:.1f} L{x2:.1f} {y2:.1f} Z" fill="{CALCE}"/>')
    p.append('</g>')
    return ''.join(p)


def etichetta(nome, sottotitolo, colore, colore_nome, serif, sans):
    out = []
    out.append('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="100mm" height="100mm">')
    out.append(f'<title>La Riviera – {nome}</title>')
    out.append('<defs><clipPath id="dentro"><circle cx="500" cy="500" r="458"/></clipPath></defs>')
    out.append(f'<circle cx="500" cy="500" r="496" fill="{CALCE}"/>')
    out.append(f'<g clip-path="url(#dentro)">{campi(colore)}</g>')

    # logo
    path, h = logo(500 - 215, 78, 430)
    out.append(path)

    # nome del prodotto: maiuscolo, spaziato, adattato alla larghezza disponibile
    testo = nome.upper()
    spazio = 0.12
    size = 136
    while serif.larghezza(testo, size, spazio) > 540:
        size -= 2
    base = 78 + h + 56 + size * 0.62
    out.append(f'<path fill="{colore_nome}" d="{serif.tracciato(testo, size, 500, base, spazio)}"/>')

    # spighe ai lati del nome
    cy = base - size * 0.32
    dx = serif.larghezza(testo, size, spazio) / 2 + 52
    out.append(f'<g transform="translate({500 - dx:.1f} {cy + 64:.1f}) rotate(-12)">{spiga(VERDE_SCURO)}</g>')
    out.append(f'<g transform="translate({500 + dx:.1f} {cy + 64:.1f}) scale(-1 1) rotate(-12)">{spiga(VERDE_SCURO)}</g>')

    # sottotitolo con filetti
    sub = sottotitolo.upper()
    ssize = 25
    ybase = base + 64
    out.append(f'<path fill="{VERDE_SCURO}" d="{sans.tracciato(sub, ssize, 500, ybase, 0.16)}"/>')
    sw = sans.larghezza(sub, ssize, 0.16) / 2
    yl = ybase - ssize * 0.34
    for lato in (-1, 1):
        x1 = 500 + lato * (sw + 18)
        x2 = 500 + lato * (sw + 70)
        out.append(f'<line x1="{x1:.1f}" y1="{yl:.1f}" x2="{x2:.1f}" y2="{yl:.1f}" stroke="{colore}" stroke-width="3" stroke-linecap="round"/>')

    # anello esterno
    out.append(f'<circle cx="500" cy="500" r="474" fill="none" stroke="{colore}" stroke-width="30"/>')
    out.append('</svg>')
    return '\n'.join(out)


def main():
    serif = Testo(FONTS / 'cormorant-garamond' / 'files' / 'cormorant-garamond-latin-700-normal.woff')
    sans = Testo(FONTS / 'source-sans-3' / 'files' / 'source-sans-3-latin-600-normal.woff')
    for file, nome, sottotitolo, colore, colore_nome in PRODOTTI:
        (QUI / f'{file}.svg').write_text(etichetta(nome, sottotitolo, colore, colore_nome, serif, sans))
        print('creato', f'etichette/{file}.svg')


if __name__ == '__main__':
    main()
