# AGENTS.md — Castle Forge

**Zero-build, zero-server.** Open `castle_forge.html` with double-click. All JS (`emu/*` + `src/*`) and assets are inlined — no bundler.

## Commands

```bash
# Regenerate assets from VRAM dumps
cd extractor && python3 extract.py

# Disasm analysis (requires sibling: TheCastleMSX_SDL2/the_castle_disasm.asm)
python3 analyze.py sub_40BB          # subroutine detail
python3 analyze.py --ram 0xEAD6      # who touches this RAM addr
python3 analyze.py --calls sub_40BB   # call tree

# Offline castle room capture (Node)
node extractor/extract_castle.js
```

## Architecture

| Path | Role |
|---|---|
| `castle_forge.html` | Single-file app — emu scripts first, then `src/*.js`, then boot inline |
| `src/core.js` | VDP renderer, gzip+b64 asset loader, `rehydrateTiles()` |
| `src/engine.js` | Game engine: physics, enemies, keys, doors, movement modes, room transitions |
| `src/editors.js` | Tile/map/entity editors + UI wiring |
| `emu/z80_core.js` | Z80 CPU (Molly Howell, MIT) |
| `emu/vdp.js` | TMS9918A VDP (Screen 2 + sprites) |
| `emu/psg.js` | AY-3-8910 PSG audio (Web Audio, 3 square + noise) |
| `emu/msx.js` | MSX machine (memory, I/O ports, custom BIOS stub — no external ROM dep) |
| `emu/emulator.js` | Emulator UI: keyboard input, 60fps render loop |
| `data/assets.json` | Canonical assets (palette, tiles, rooms, player, sprites) — gzip+b64 in `<script id="embedded-assets">` |
| `vram/` | Raw openMSX Physical VRAM dumps (`.bin`), consumed by `extract.py` |
| `REVERSE_ENGINEERING.md` | Detailed RE findings: player RAM state, movement logic, collision rules, entity classification |

## Module pattern

NO ES modules — plain `'use strict'` IIFE. `Engine`, `ASSETS`, `STATE`, `Emulator` etc. are globals bridged through the shared inline `<script>` block.

## Engine quirks

- **Two movement modes** (UI-switchable): `platform` (gravity+jump, default) and `grid` (tile-snapped, faithful to MSX original).
- **Collision**: primary `tile & 0x80`, secondary `tile & 0x0A`.
- **Room navigation**: BCD grid — `room_x` nibbles encode (row, col). `changeRoom` decodes with DAA.
- **Entity behavior**: per-type defaults (`TYPE_DEFAULTS` in engine.js) + per-object `behavior` override. `behaviorOf()` resolves at runtime.
- **Tiles deduplicated**: `tile_pool` (unique patterns) + per-room `tile_refs`. `rehydrateTiles()` rebuilds on load.
- **Entity position offset**: `x = col*8 + 8, y = row*8 + 31` (`ORIGIN_OFFSET` in engine.js).

## Gotchas

- Asset JSON is gzip-compressed+base64 in `<script id="embedded-assets">`. After editing assets via the app's export/import, you must **manually re-embed** or the app uses the stale inline copy.
- 39 of 100 rooms have **zero objects** (confirmed at `0xE494`). Correct — transit/architecture rooms.
- Audio: PSG via Web Audio. First click activates (browser autoplay policy). Game is nearly silent — only sporadic SFX.
- `emu/msx.js` contains a custom BIOS stub (~20 standard routines). No external ROM dependency.
- `analyze.py` tool requires a sibling directory `TheCastleMSX_SDL2/` with `the_castle_disasm.asm`.
