#!/usr/bin/env python3
"""Add `dark:` partners to the literal slate/indigo/amber/rose colour utilities of the HeyMogul components.

The HeyMogul reference is light; the Studio keeps its Light/Dark/System preference, so the shell must render dark too. Tailwind's
`dark:` variant is already keyed to [data-theme="dark"] (web/tailwind.config.js), so this only needs class strings.
Idempotent: a token that already has its dark partner is left alone. Usage: tools/hm-dark-classes.py <file>...   (use --check to only report)"""
import re, sys

# (kind, color) -> dark colour class suffix (without the kind prefix). Only the vocabulary the HM components use.
DARK = {
  ('bg', 'white'): 'slate-900', ('bg', 'slate-50'): 'slate-800', ('bg', 'slate-100'): 'slate-800', ('bg', 'slate-200'): 'slate-700',
  ('text', 'slate-900'): 'slate-100', ('text', 'slate-800'): 'slate-200', ('text', 'slate-700'): 'slate-300', ('text', 'slate-600'): 'slate-300',
  ('text', 'slate-500'): 'slate-400', ('text', 'slate-400'): 'slate-500',
  ('border', 'slate-100'): 'slate-800', ('border', 'slate-200'): 'slate-700', ('border', 'slate-300'): 'slate-600',
  ('bg', 'amber-50'): 'amber-950', ('text', 'amber-900'): 'amber-200', ('text', 'amber-800'): 'amber-200',
  ('border', 'amber-200'): 'amber-800', ('border', 'amber-300'): 'amber-700',
  ('bg', 'indigo-50'): 'indigo-950', ('text', 'indigo-700'): 'indigo-300', ('text', 'indigo-600'): 'indigo-400', ('text', 'indigo-500'): 'indigo-400',
  ('border', 'indigo-200'): 'indigo-800', ('border', 'indigo-300'): 'indigo-700',
  ('bg', 'rose-50'): 'rose-950', ('text', 'rose-700'): 'rose-300',
}
TOKEN = re.compile(r"(?<![\w:/\[-])((?:[a-z0-9-]+:)*)(bg|text|border)-(white|slate-\d+|indigo-\d+|amber-\d+|rose-\d+)(/\d+)?(?![\w-])")

def convert(text):
    out, added = [], 0
    pos = 0
    for m in TOKEN.finditer(text):
        prefix, kind, color, opacity = m.group(1), m.group(2), m.group(3), m.group(4) or ''
        if 'dark:' in prefix:
            continue
        partner = DARK.get((kind, color))
        if partner is None:
            continue
        dark_token = f"dark:{prefix}{kind}-{partner}{opacity}"
        # idempotent: skip if the same dark token is already adjacent in the file (cheap check on the surrounding string literal)
        start = text.rfind('\n', 0, m.start()) + 1
        end = text.find('\n', m.end()); end = len(text) if end < 0 else end
        if dark_token in text[start:end]:
            continue
        out.append(text[pos:m.end()]); out.append(' ' + dark_token); pos = m.end(); added += 1
    out.append(text[pos:])
    return ''.join(out), added

if __name__ == '__main__':
    check = '--check' in sys.argv
    for path in [a for a in sys.argv[1:] if not a.startswith('--')]:
        src = open(path, encoding='utf8').read()
        new, n = convert(src)
        print(f"{path}: {n} dark partner(s) {'would be ' if check else ''}added")
        if not check and n: open(path, 'w', encoding='utf8').write(new)
