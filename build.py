#!/usr/bin/env python3
"""Assemble src/ into a single self-contained index.html."""
from pathlib import Path
root = Path(__file__).parent
src = root / 'src'
r = lambda n: (src / n).read_text(encoding='utf-8')
scripts = ['three.js', 'sim.js', 'render.js', 'audio.js', 'net.js', 'app.js']
html = f'''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b1017">
<meta name="description" content="Pitch Shift 3D: футбол 11 на 11 в браузере с тремя камерами и онлайн-матчами по ссылке.">
<title>Pitch Shift 3D — Футбол</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%23ccf568'/%3E%3Ccircle cx='16' cy='16' r='5' fill='%230e141b'/%3E%3C/svg%3E">
<style>{r('fonts.css')}
{r('style.css')}</style>
</head>
<body>
{r('body.html')}
''' + ''.join(f'<script>{r(s)}</script>\n' for s in scripts) + '</body>\n</html>\n'
(root / 'index.html').write_text(html, encoding='utf-8')
print('index.html', len(html.encode()) // 1024, 'KB')
