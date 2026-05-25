#!/usr/bin/env python3
"""
The Castle — Extractor de assets desde dumps Physical VRAM (openMSX) a JSON.

El TMS9918A en Screen 2 (Graphics II) organiza la VRAM física así:
    0x0000-0x17FF  pattern table  (3 bancos de 0x800 = 256 tiles c/u)
    0x1800-0x1AFF  name table     (768 bytes = 32 cols x 24 filas)
    0x1B00-0x1B7F  sprite attrs   (32 sprites x 4 bytes: y, x, pattern, color)
    0x1B80-0x1BFF  (sin usar en S2)
    0x2000-0x37FF  color table    (3 bancos de 0x800, 1 byte color por fila de tile)
    0x3800-0x3FFF  sprite patterns(256 patrones de 8 bytes / 64 de 32 bytes si 16x16)

Cada "tercio" de pantalla (filas 0-7, 8-15, 16-23) usa su propio banco de
patrones y colores, por eso un mismo índice de tile puede verse distinto en
cada tercio. Para el editor tratamos los tiles como (patrón 8 bytes + color
8 bytes) y registramos en qué banco aparecen.

Salida: data/assets.json con paleta, tiles, salas (name table) y sprites.
"""
import json
import sys
import os

# Paleta TMS9918A — RGBA. Índice 0 = transparente.
PALETTE = [
    [0, 0, 0, 0],        # 0 transparent
    [0, 0, 0, 255],      # 1 black
    [33, 200, 66, 255],  # 2 medium green
    [94, 220, 120, 255], # 3 light green
    [84, 85, 237, 255],  # 4 dark blue
    [125, 118, 252, 255],# 5 light blue
    [212, 82, 77, 255],  # 6 dark red
    [66, 235, 245, 255], # 7 cyan
    [252, 85, 84, 255],  # 8 medium red
    [255, 121, 120, 255],# 9 light red
    [212, 193, 84, 255], # A dark yellow
    [230, 206, 128, 255],# B light yellow
    [33, 176, 59, 255],  # C dark green
    [201, 91, 186, 255], # D magenta
    [204, 204, 204, 255],# E grey
    [255, 255, 255, 255],# F white
]

NAME_BASE   = 0x1800
SPRITE_ATTR = 0x1B00
SPRITE_PAT  = 0x3800   # sprite pattern table (2KB)
PATTERN_BASE = 0x0000
COLOR_BASE   = 0x2000
BANK_SIZE    = 0x800   # 2KB por banco / tercio


def extract_sprite_patterns(vram):
    """Extrae los 64 patrones de sprite de 16x16 (32 bytes c/u).
    Cada patrón = 4 cuadrantes de 8x8 en orden column-major del TMS9918A:
    [top-left, bottom-left, top-right, bottom-right].
    Devolvemos cada uno como matriz 16x16 de 0/1 (monocromo, el color lo da
    el atributo del sprite). Así el editor puede componer capas libremente.
    """
    pats = []
    for i in range(64):
        base = SPRITE_PAT + i * 32
        grid = [[0] * 16 for _ in range(16)]
        for q, (qx, qy) in enumerate([(0, 0), (0, 8), (8, 0), (8, 8)]):
            for r in range(8):
                b = vram[base + q * 8 + r]
                for c in range(8):
                    if (b >> (7 - c)) & 1:
                        grid[qy + r][qx + c] = 1
        # guardamos compacto: 16 filas de uint16 (bitmask de 16 px)
        rows = []
        for y in range(16):
            mask = 0
            for x in range(16):
                if grid[y][x]:
                    mask |= (1 << (15 - x))
            rows.append(mask)
        pats.append(rows)
    return pats


def extract_tiles(vram):
    """Extrae los 256 tiles de cada uno de los 3 bancos.
    Devuelve lista de bancos; cada banco es lista de 256 tiles.
    Cada tile = {'pattern': [8 bytes], 'color': [8 bytes]}.
    """
    banks = []
    for b in range(3):
        tiles = []
        for t in range(256):
            pat = list(vram[PATTERN_BASE + b * BANK_SIZE + t * 8:
                            PATTERN_BASE + b * BANK_SIZE + t * 8 + 8])
            col = list(vram[COLOR_BASE + b * BANK_SIZE + t * 8:
                            COLOR_BASE + b * BANK_SIZE + t * 8 + 8])
            tiles.append({'pattern': pat, 'color': col})
        banks.append(tiles)
    return banks


def extract_nametable(vram):
    """768 bytes -> matriz 24x32 de índices de tile."""
    nt = []
    for row in range(24):
        nt.append(list(vram[NAME_BASE + row * 32: NAME_BASE + row * 32 + 32]))
    return nt


def extract_sprites(vram):
    """Tabla de atributos de sprites. Filtra terminadores (y=0xD0) y
    los sprites 'apagados' fuera de pantalla."""
    sprites = []
    for i in range(32):
        y, x, pat, col = vram[SPRITE_ATTR + i * 4: SPRITE_ATTR + i * 4 + 4]
        if y == 0xD0:
            break  # terminador: el resto se ignora
        # y=209 (0xD1) y patrones de fuente suelen ser HUD/relleno; los dejamos
        sprites.append({'slot': i, 'y': y, 'x': x, 'pattern': pat, 'color': col})
    return sprites


def tile_to_ascii(tile):
    """Render ASCII rápido de un tile para inspección/debug."""
    out = []
    for r in range(8):
        pat = tile['pattern'][r]
        out.append(''.join('#' if (pat >> (7 - b)) & 1 else '.' for b in range(8)))
    return out


def extract_room(path, name):
    vram = open(path, 'rb').read()
    if len(vram) < 0x3800:
        print(f"  WARN: {path} parece incompleto ({len(vram)} bytes)")
    return {
        'name': name,
        'source': os.path.basename(path),
        'nametable': extract_nametable(vram),
        'sprites': extract_sprites(vram),
        'tiles': extract_tiles(vram),   # tiles tal cual estaban en esta sala
    }


def extract_sprite_bank_from_rom(rom_path, base=0x5DD6, count=48):
    """Extrae un banco de sprites mono 16x16 desde la ROM, para que el editor
    de entidades pueda asignarlos a enemigos/objetos. Cada uno como 16 uint16.
    """
    if not os.path.exists(rom_path):
        return None
    rom = open(rom_path, 'rb').read()

    def decode(off):
        rows = [0] * 16
        for q, (qx, qy) in enumerate([(0, 0), (0, 8), (8, 0), (8, 8)]):
            for r in range(8):
                if off + q * 8 + r < len(rom):
                    b = rom[off + q * 8 + r]
                    for c in range(8):
                        if (b >> (7 - c)) & 1:
                            rows[qy + r] |= (1 << (15 - (qx + c)))
        return rows

    bank = []
    for i in range(count):
        bank.append({'addr': base + i * 32, 'rows': decode(base + i * 32)})
    return bank


def extract_player_from_rom(rom_path):
    """Extrae los frames del sprite del jugador directamente de la ROM.

    Los sprites del jugador viven en 0x5DD6 (verificado: coincide byte a byte
    con la VRAM). Cada frame se compone de 3 capas de color superpuestas
    (cyan / rojo / amarillo), cada capa = 1 sprite 16x16 = 32 bytes.
    Frame completo = 96 bytes. El jugador usa 4 frames de animación.

    Devuelve lista de frames; cada frame = lista de 3 capas;
    cada capa = {'color': idx, 'rows': [16 uint16]}.
    """
    if not os.path.exists(rom_path):
        return None
    rom = open(rom_path, 'rb').read()
    PLAYER_BASE = 0x5DD6
    LAYER_COLORS = [0x07, 0x08, 0x0B]   # cyan, rojo, amarillo
    NUM_FRAMES = 4

    def decode_sprite(off):
        rows = [0] * 16
        for q, (qx, qy) in enumerate([(0, 0), (0, 8), (8, 0), (8, 8)]):
            for r in range(8):
                b = rom[off + q * 8 + r]
                for c in range(8):
                    if (b >> (7 - c)) & 1:
                        rows[qy + r] |= (1 << (15 - (qx + c)))
        return rows

    frames = []
    for fr in range(NUM_FRAMES):
        foff = PLAYER_BASE + fr * 96
        layers = []
        for li, col in enumerate(LAYER_COLORS):
            layers.append({'color': col, 'rows': decode_sprite(foff + li * 32)})
        frames.append(layers)
    return {'base_addr': PLAYER_BASE, 'frames': frames,
            'layer_colors': LAYER_COLORS}


def main():
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    vram_dir = os.path.join(base, '..', 'TheCastleMSX_SDL2', 'vram')
    rom_path = os.path.join(base, '..', 'TheCastleMSX_SDL2',
                            'The_Castle_-_ASCII__1986___GoodMSX___356_.rom')
    out_path = os.path.join(base, 'data', 'assets.json')

    dumps = [
        ('The Castle PhVRAM Title.bin', 'title'),
        ('The Castle PhVRAM Screen 1_Play.bin', 'screen1_play'),
    ]

    rooms = []
    for fname, rname in dumps:
        p = os.path.join(vram_dir, fname)
        if os.path.exists(p):
            print(f"Extrayendo: {fname} -> room '{rname}'")
            rooms.append(extract_room(p, rname))
        else:
            print(f"  (omitido, no existe: {p})")

    player = extract_player_from_rom(rom_path)
    if player:
        # mapeo de frames a estados de animación (0-3 = caminata, idle = 0)
        player['anim'] = {
            'idle': [0],
            'walk': [0, 1, 2, 3],
            'jump': [3],   # placeholder hasta identificar el sprite de salto
        }
        print(f"Jugador extraído de ROM @ 0x{player['base_addr']:04X}: "
              f"{len(player['frames'])} frames x 3 capas")

    sprite_bank = extract_sprite_bank_from_rom(rom_path)
    if sprite_bank:
        print(f"Banco de sprites extraído: {len(sprite_bank)} sprites 16x16")

    assets = {
        'meta': {
            'game': 'The Castle (ASCII, 1986)',
            'vdp': 'TMS9918A Screen 2 (Graphics II)',
            'screen': {'width': 256, 'height': 192, 'cols': 32, 'rows': 24},
            'tile_size': 8,
            'note': 'Tiles por banco/tercio: cada room trae sus 3 bancos x 256 tiles.',
        },
        'palette': PALETTE,
        'player': player,
        'sprite_bank': sprite_bank,
        'rooms': rooms,
    }

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w') as f:
        json.dump(assets, f)
    size = os.path.getsize(out_path)
    print(f"\nOK -> {out_path} ({size:,} bytes, {len(rooms)} salas)")

    for r in rooms:
        used = set()
        for row in r['nametable']:
            used.update(row)
        print(f"  {r['name']}: {len(r['sprites'])} sprites activos, "
              f"{len(used)} tiles únicos en name table")


if __name__ == '__main__':
    main()
