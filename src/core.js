/* ============================================================================
 * CASTLE FORGE — núcleo
 * Carga de assets (embebidos gzip+b64, o desde archivo), render del VDP
 * TMS9918A Screen 2, estado global de la app.
 * ========================================================================== */
'use strict';

const SCREEN = { W: 256, H: 192, COLS: 32, ROWS: 24, TILE: 8 };
let ASSETS = null;       // { meta, palette, rooms[] }
let STATE = {
  view: 'emu',           // emu | play | tiles | map | ent
  roomIdx: 1,            // arranca en screen1_play
  bank: 0,               // banco/tercio activo para edición de tiles
  selTile: 0x10,
  selColorInk: 0xF,
  selColorPaper: 0x1,
  selEntity: null,
  scale: 3,
};

/* ---- carga de assets embebidos (gzip nativo, sin librerías externas) ---- */
async function loadEmbedded() {
  const b64 = document.getElementById('embedded-assets').textContent.trim();
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bin]).stream().pipeThrough(ds);
  const json = await new Response(stream).text();
  const data = JSON.parse(json);
  return rehydrateTiles(data);
}

// Reconstruye room.tiles desde el pool global deduplicado (tile_pool + tile_refs).
// Mantiene compatibilidad con salas que ya traen tiles inline.
function rehydrateTiles(data) {
  if (data.tile_pool) {
    const pool = data.tile_pool;
    for (const r of data.rooms) {
      if (r.tile_refs) {
        r.tiles = r.tile_refs.map(bank =>
          bank.map(idx => ({ pattern: pool[idx].p, color: pool[idx].c })));
        delete r.tile_refs;
      }
    }
    delete data.tile_pool;
  }
  return data;
}

/* ---- paleta a CSS ---- */
function palCss(i) {
  const p = ASSETS.palette[i & 0xF];
  return `rgba(${p[0]},${p[1]},${p[2]},${p[3] / 255})`;
}

/* ---- render de un tile (patrón+color, 8x8) sobre un ImageData ---- */
function renderTileTo(img, ox, oy, tile, transparentAsBlack = true) {
  const pal = ASSETS.palette;
  for (let r = 0; r < 8; r++) {
    const pat = tile.pattern[r];
    const col = tile.color[r];
    const ink = pal[(col >> 4) & 0xF];
    const paper = pal[col & 0xF];
    for (let b = 0; b < 8; b++) {
      const on = (pat >> (7 - b)) & 1;
      let c = on ? ink : paper;
      const px = ox + b, py = oy + r;
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const o = (py * img.width + px) * 4;
      if (c[3] === 0 && transparentAsBlack) c = [0, 0, 0, 255];
      img.data[o] = c[0]; img.data[o + 1] = c[1];
      img.data[o + 2] = c[2]; img.data[o + 3] = c[3];
    }
  }
}

/* ---- render de una sala completa (name table) a un canvas ---- */
function renderRoom(ctx, room, opts = {}) {
  const img = ctx.createImageData(SCREEN.W, SCREEN.H);
  // fondo negro
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 0; img.data[i + 1] = 0; img.data[i + 2] = 0; img.data[i + 3] = 255;
  }
  const nt = room.nametable;
  for (let row = 0; row < SCREEN.ROWS; row++) {
    const bank = (row / 8) | 0;
    for (let col = 0; col < SCREEN.COLS; col++) {
      const idx = nt[row][col];
      const tile = room.tiles[bank][idx];
      renderTileTo(img, col * 8, row * 8, tile);
    }
  }
  ctx.putImageData(img, 0, 0);
}

/* ---- render de sprites de una sala (16x16, modo MSX) sobre el ctx ya pintado ---- */
function renderSprites(ctx, room) {
  // sprite patterns viven en el dump original; aquí usamos los tiles de bank0
  // como aproximación de patrón de sprite (los sprites del juego comparten
  // tiles con la pattern table en muchos casos). Para fidelidad total se
  // extraerían de 0x3800; se hará en la fase de extracción de sprites.
  // Por ahora marcamos posición.
  // (el motor real dibujará el sprite del jugador desde sus tiles)
}

/* ---- utilidades de tiles únicos por sala ---- */
function uniqueTiles(room) {
  const set = new Set();
  for (const row of room.nametable) for (const t of row) set.add(t);
  return [...set].sort((a, b) => a - b);
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 1600);
}
