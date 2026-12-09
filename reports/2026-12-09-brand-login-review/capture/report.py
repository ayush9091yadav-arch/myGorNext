# report.py <scratch> <report dir>: builds before/ after/ compare/ and index.html; says which pairs are the same picture
import os, sys, html
from PIL import Image, ImageDraw, ImageFont, ImageChops
SP, OUT = sys.argv[1], sys.argv[2]
for d in ('before', 'after', 'compare'): os.makedirs(f'{OUT}/{d}', exist_ok=True)
names = sorted(f for f in os.listdir(SP + '/before') if f.endswith('.png') and not f.startswith('FAILED'))
def font(n):
    for p in ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf']:
        if os.path.exists(p): return ImageFont.truetype(p, n)
    return ImageFont.load_default()
F = font(22)
def shrink(src, dst, maxw):
    im = Image.open(src).convert('RGB')
    if im.width > maxw: im = im.resize((maxw, round(im.height * maxw / im.width)), Image.LANCZOS)
    im.quantize(colors=256, method=Image.MEDIANCUT, dither=Image.NONE).save(dst, optimize=True); return im
def same(a, b):
    x, y = Image.open(a).convert('RGB'), Image.open(b).convert('RGB')
    if x.size != y.size: return False
    d = ImageChops.difference(x, y).convert('L'); h = d.histogram()
    return sum(h[9:]) <= x.width * x.height * 0.0005   # anti-alias noise only
rows, state = [], {}
for n in names:
    b, a = SP + '/before/' + n, SP + '/after/' + n
    if not os.path.exists(a): print('no after for', n); continue
    wide = n.startswith('T')
    maxw = 1000 if wide else 585
    bi = shrink(b, OUT + '/before/' + n, maxw); ai = shrink(a, OUT + '/after/' + n, maxw)
    state[n] = same(b, a)
    gap, top = 24, 44
    W = bi.width + ai.width + gap * 3; H = max(bi.height, ai.height) + top + gap
    c = Image.new('RGB', (W, H), (234, 237, 237)); d = ImageDraw.Draw(c)
    d.text((gap, 10), 'Before', fill=(95, 90, 82), font=F)
    d.text((gap * 2 + bi.width, 10), 'After' + (' (same picture)' if state[n] else ''), fill=(11, 107, 58), font=F)
    c.paste(bi, (gap, top)); c.paste(ai, (gap * 2 + bi.width, top))
    c.save(OUT + '/compare/' + n[:-4] + '.jpg', quality=82, optimize=True); rows.append(n)
groups = [('Sign in', '0'), ('Home', '1'), ('Shop', '2'), ('Search and the product list', '3'), ('Product page', '4'), ('Brand store and customer offers', '5'), ('You', '6'), ('Whole-app states', '9'), ('iPad width', 'T'), ('Store logins (check: nothing of a store changed)', 'S')]
h = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>myGroNext brand login: review, before and after</title><style>body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#EAEDED;color:#171717}header{background:#fff;padding:20px 24px;border-bottom:1px solid #ddd}h1{margin:0 0 4px;font-size:22px}h2{margin:28px 24px 8px;font-size:18px}p{margin:0;color:#5F5A52}.g{display:flex;flex-wrap:wrap;gap:16px;padding:0 24px}figure{margin:0;background:#fff;border-radius:12px;padding:12px;box-shadow:0 1px 2px rgba(15,17,17,.08)}figure img{display:block;max-width:100%;height:auto;max-height:900px;border-radius:6px}figcaption{margin-top:8px;font-weight:600}figcaption span{font-weight:400;color:#5F5A52}a{color:#007185}nav{padding:12px 24px;display:flex;flex-wrap:wrap;gap:12px}</style></head><body><header><h1>myGroNext brand login: review, before and after</h1><p>Branch fix/brand-login-redesign, 09-12-2026. Each picture: before on the left, after on the right. Click a picture for full size. What was found and changed per screen is in <a href="README.md">README.md</a>. Made-up brands, people and products only.</p></header><nav>']
h += [f'<a href="#g{k}">{html.escape(t)}</a>' for t, k in groups]; h.append('</nav>')
for t, k in groups:
    rs = [n for n in rows if n[0] == k]
    if not rs: continue
    h.append(f'<h2 id="g{k}">{html.escape(t)}</h2><div class="g">')
    for n in rs: h.append(f'<figure><a href="compare/{n[:-4]}.jpg"><img loading="lazy" src="compare/{n[:-4]}.jpg" alt="{n[:-4]} before and after"></a><figcaption>{n[:-4]} <span>{"same picture" if state[n] else "changed"}</span></figcaption></figure>')
    h.append('</div>')
h.append('<p style="padding:24px">Pictures are the app\'s own code drawn by its web build in a headless browser, not a phone.</p></body></html>')
open(OUT + '/index.html', 'w').write('\n'.join(h))
print(len(rows), 'pages;', 'changed:', ' '.join(n[:-4] for n in rows if not state[n]))
