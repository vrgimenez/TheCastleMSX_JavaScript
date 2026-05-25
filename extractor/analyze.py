#!/usr/bin/env python3
"""
Analizador del disasm de The Castle. Construye:
  - índice de subrutinas (label -> rango de líneas)
  - grafo de llamadas (qué sub llama a qué sub)
  - accesos a RAM por subrutina (qué direcciones 0xEXXX lee/escribe)
  - resumen legible por subrutina

Uso:
  python3 analyze.py sub_40BB          # detalle de una subrutina
  python3 analyze.py --calls sub_40BB  # árbol de llamadas
  python3 analyze.py --ram 0xEAD6      # quién toca esa dirección de RAM
"""
import re
import sys
import os

DISASM = os.path.join(os.path.dirname(__file__), '..', '..',
                      'TheCastleMSX_SDL2', 'the_castle_disasm.asm')

# Nombres conocidos de variables RAM (de game.h del port + análisis)
RAM_NAMES = {
    0xE320: 'player_x', 0xE321: 'player_y_tiles', 0xE324: 'lives',
    0xE333: 'room_number', 0xE334: 'player_col', 0xE335: 'player_row',
    0xE33D: 'score', 0xE340: 'hiscore',
    0xE496: 'tilemap',
    0xEAC9: 'frame_ctr', 0xEACA: 'player_speed', 0xEACB: 'anim_frame',
    0xEACC: 'facing', 0xEAD6: 'move_transition', 0xEAD7: 'tile_data_ptr',
    0xEAE0: 'game_over', 0xEAE1: 'room_exit', 0xEAE2: 'map_clear_flag',
    0xEAE3: 'restart_flag', 0xEAE4: 'intro_active', 0xEAE8: 'enemies_active',
}


def load():
    return open(DISASM, encoding='latin-1').read().splitlines()


def index_subs(lines):
    """Devuelve dict label -> (start_idx, end_idx) y lista ordenada."""
    subs = {}
    cur = None
    start = 0
    order = []
    for i, ln in enumerate(lines):
        m = re.match(r'^; --- (sub_[0-9A-Fa-f]+|BIOS_\w+) ---', ln)
        if m:
            if cur:
                subs[cur] = (start, i)
            cur = m.group(1)
            start = i
            order.append(cur)
    if cur:
        subs[cur] = (start, len(lines))
    return subs, order


def sub_body(lines, subs, label):
    if label not in subs:
        return []
    s, e = subs[label]
    return lines[s:e]


def analyze_sub(lines, subs, label):
    body = sub_body(lines, subs, label)
    calls = []
    ram_read = set()
    ram_write = set()
    jumps = []
    for ln in body:
        # CALL / JP / JR a sub_XXXX
        for m in re.finditer(r'\b(?:CALL|JP|JR)\b[^;]*?(sub_[0-9A-Fa-f]+|0x[0-9A-Fa-f]{4}|BIOS_\w+)', ln):
            tgt = m.group(1)
            if 'CALL' in ln:
                calls.append(tgt)
            else:
                jumps.append(tgt)
        # accesos a RAM: LD (0xEXXX),A = write ; LD A,(0xEXXX) = read
        for m in re.finditer(r'LD\s+\(0x([0-9A-Fa-f]{4})\)', ln):
            ram_write.add(int(m.group(1), 16))
        for m in re.finditer(r'LD\s+\w+,\(0x([0-9A-Fa-f]{4})\)', ln):
            ram_read.add(int(m.group(1), 16))
    return {
        'label': label,
        'lines': len(body),
        'calls': calls,
        'jumps': jumps,
        'ram_read': sorted(ram_read),
        'ram_write': sorted(ram_write),
    }


def fmt_ram(addrs):
    out = []
    for a in addrs:
        nm = RAM_NAMES.get(a)
        out.append(f"0x{a:04X}({nm})" if nm else f"0x{a:04X}")
    return ', '.join(out) if out else '—'


def print_sub(lines, subs, label):
    a = analyze_sub(lines, subs, label)
    print(f"=== {label} ({a['lines']} líneas) ===")
    print(f"  CALL: {', '.join(dict.fromkeys(a['calls'])) or '—'}")
    print(f"  JR/JP: {', '.join(dict.fromkeys(a['jumps'])) or '—'}")
    print(f"  RAM lee:    {fmt_ram(a['ram_read'])}")
    print(f"  RAM escribe:{fmt_ram(a['ram_write'])}")


def call_tree(lines, subs, label, depth=0, seen=None, maxdepth=3):
    if seen is None:
        seen = set()
    if depth > maxdepth or label in seen:
        return
    seen.add(label)
    a = analyze_sub(lines, subs, label)
    indent = '  ' * depth
    rw = fmt_ram(a['ram_write'])
    print(f"{indent}{label}  [w:{rw[:60]}]")
    for c in dict.fromkeys(a['calls']):
        if c.startswith('sub_'):
            call_tree(lines, subs, c, depth + 1, seen, maxdepth)


def who_touches(lines, subs, order, addr):
    print(f"=== Subrutinas que tocan 0x{addr:04X} ({RAM_NAMES.get(addr,'?')}) ===")
    for label in order:
        if not label.startswith('sub_'):
            continue
        a = analyze_sub(lines, subs, label)
        tags = []
        if addr in a['ram_read']:
            tags.append('R')
        if addr in a['ram_write']:
            tags.append('W')
        if tags:
            print(f"  {label}: {'/'.join(tags)}")


def main():
    lines = load()
    subs, order = index_subs(lines)
    if len(sys.argv) < 2:
        print(f"Total subrutinas: {len([s for s in order if s.startswith('sub_')])}")
        print("Uso: analyze.py sub_XXXX | --calls sub_XXXX | --ram 0xEXXX")
        return
    if sys.argv[1] == '--calls':
        call_tree(lines, subs, sys.argv[2])
    elif sys.argv[1] == '--ram':
        who_touches(lines, subs, order, int(sys.argv[2], 16))
    else:
        for label in sys.argv[1:]:
            print_sub(lines, subs, label)
            print()


if __name__ == '__main__':
    main()
