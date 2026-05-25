/* ============================================================================
 * CASTLE FORGE — editores (tiles / mapas / entidades) + UI
 * ========================================================================== */
'use strict';

const stage = document.getElementById('stage');
const sctx = stage.getContext('2d');
const left = document.getElementById('leftPanel');
const right = document.getElementById('rightPanel');

function curRoom() { return ASSETS.rooms[STATE.roomIdx]; }

/* --------------------------------------------------------------------------
 * Selector de sala (compartido por todas las vistas)
 * ------------------------------------------------------------------------ */
function roomSelectorHtml() {
  const opts = ASSETS.rooms.map((r, i) =>
    `<option value="${i}" ${i === STATE.roomIdx ? 'selected' : ''}>${r.name}</option>`).join('');
  return `<div class="sec"><h2>SALA</h2>
    <div class="row"><select id="roomSel">${opts}</select></div>
    <div class="hint">${ASSETS.rooms.length} salas cargadas</div></div>`;
}
function wireRoomSelector() {
  const s = document.getElementById('roomSel');
  if (s) s.onchange = () => { STATE.roomIdx = +s.value; render(); };
}

/* ==========================================================================
 * VISTA: MOTOR
 * ======================================================================== */
function viewPlay() {
  document.getElementById('fMode').textContent = 'MOTOR';
  const B = Engine.behavior;
  left.innerHTML = roomSelectorHtml() + `
    <div class="sec"><h2>CONTROLES</h2>
      <div class="hint">← → / A D — mover<br>↑ / W / Espacio — saltar</div></div>
    <div class="sec"><h2>MODO DE MOVIMIENTO</h2>
      <div class="row"><select id="moveMode">
        <option value="platform" ${B.movementMode === 'platform' ? 'selected' : ''}>Plataformas (gravedad+salto)</option>
        <option value="grid" ${B.movementMode === 'grid' ? 'selected' : ''}>Grilla (fiel al original)</option>
      </select></div>
      <div class="hint">El original es de grilla (trepar por celdas, estilo Lode Runner). Ver REVERSE_ENGINEERING.md</div>
    </div>
    <div class="sec"><h2>COMPORTAMIENTO</h2>
      <div class="row"><label>Velocidad</label><input id="bSpeed" type="range" min="0.5" max="4" step="0.1" value="${B.moveSpeed}"></div>
      <div class="row"><label>Salto</label><input id="bJump" type="range" min="-9" max="-2" step="0.1" value="${B.jumpForce}"></div>
      <div class="row"><label>Gravedad</label><input id="bGrav" type="range" min="0.1" max="0.9" step="0.05" value="${B.gravity}"></div>
      <div class="row"><label>Caída máx</label><input id="bFall" type="range" min="3" max="12" step="0.5" value="${B.maxFall}"></div>
      <div class="hint" id="bReadout"></div>
    </div>
    <div class="sec">
      <button class="btn" id="btnPlayStart" style="background:var(--accent);color:#000">▶ Jugar el castillo (desde el inicio)</button>
      <div class="hint" style="margin-top:4px">Caminá entre las salas, recogé las
      llaves y evitá los enemigos. Modo grilla con transiciones entre salas.</div>
    </div>
    <div class="sec">
      <button class="btn" id="btnReset">⟲ Reiniciar posición</button>
      <button class="btn" id="btnRestart">↻ Reiniciar partida</button>
      <div class="hint" style="margin-top:6px">Estos valores viven en <b>BEHAVIOR</b> dentro de <b>engine.js</b>. Acá los ajustás en vivo.</div>
    </div>`;
  right.innerHTML = `<div class="sec"><h2>TILES TRANSPARENTES</h2>
    <div class="hint">Tiles que NO colisionan (atravesables). Click para alternar.</div>
    <div class="tilegrid" id="passGrid" style="margin-top:8px"></div></div>`;
  wireRoomSelector();
  document.getElementById('btnReset').onclick = () => Engine.start(sctx, curRoom());
  document.getElementById('btnRestart').onclick = () => Engine.reset();
  document.getElementById('btnPlayStart').onclick = () => {
    // arrancar en modo grilla desde la primera sala del castillo (con objetos)
    Engine.behavior.movementMode = 'grid';
    // buscar la sala inicial: la que tiene room_x=0x70 (la del demo) o la primera castle
    let startRoom = ASSETS.rooms.find(r => r.meta && r.meta.room_x === 0x70)
                 || ASSETS.rooms.find(r => r.name.startsWith('castle') && (r.entities || []).length)
                 || curRoom();
    STATE.roomIdx = ASSETS.rooms.indexOf(startRoom);
    Engine.start(sctx, startRoom);
    toast('¡A jugar! Caminá entre las salas con ← → ↑ ↓');
  };
  document.getElementById('moveMode').onchange = (ev) => {
    Engine.behavior.movementMode = ev.target.value; Engine.start(sctx, curRoom());
    toast('Modo: ' + ev.target.value);
  };

  // sliders de comportamiento en vivo
  const ro = document.getElementById('bReadout');
  const sync = () => {
    B.moveSpeed = +document.getElementById('bSpeed').value;
    B.jumpForce = +document.getElementById('bJump').value;
    B.gravity = +document.getElementById('bGrav').value;
    B.maxFall = +document.getElementById('bFall').value;
    ro.textContent = `vel ${B.moveSpeed} · salto ${B.jumpForce} · grav ${B.gravity} · caída ${B.maxFall}`;
  };
  ['bSpeed', 'bJump', 'bGrav', 'bFall'].forEach(id =>
    document.getElementById(id).oninput = sync);
  sync();

  // grilla de tiles únicos para marcar atravesables
  const room = curRoom();
  const grid = document.getElementById('passGrid');
  const uniq = uniqueTiles(room).slice(0, 64);
  const pass = window._pass || (window._pass = new Set([0x00]));
  uniq.forEach(idx => {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const cc = c.getContext('2d');
    const img = cc.createImageData(8, 8);
    renderTileTo(img, 0, 0, room.tiles[0][idx]);
    cc.putImageData(img, 0, 0);
    if (pass.has(idx)) c.classList.add('on');
    c.title = '0x' + idx.toString(16);
    c.onclick = () => {
      if (pass.has(idx)) pass.delete(idx); else pass.add(idx);
      c.classList.toggle('on');
      Engine.setPassThrough(pass);
    };
    grid.appendChild(c);
  });
  Engine.setPassThrough(pass);
  Engine.start(sctx, room);
}

/* ==========================================================================
 * VISTA: EDITOR DE TILES (pixel art con paleta TMS9918A)
 * ======================================================================== */
let tileEditState = { idx: 0x10 };
function viewTiles() {
  Engine.stop();
  document.getElementById('fMode').textContent = 'EDITOR TILES';
  const room = curRoom();
  left.innerHTML = roomSelectorHtml() + `
    <div class="sec"><h2>BANCO / TERCIO</h2>
      <div class="banktabs" id="bankTabs">
        ${[0, 1, 2].map(b => `<div class="banktab ${b === STATE.bank ? 'on' : ''}" data-b="${b}">T${b}</div>`).join('')}
      </div>
      <div class="hint">Cada tercio de pantalla usa su propio banco de patrones/colores.</div>
    </div>
    <div class="sec"><h2>TILESET (256)</h2>
      <div class="tilegrid" id="tileset"></div>
    </div>`;
  right.innerHTML = `
    <div class="sec"><h2>TILE 0x<span id="tHex">10</span></h2>
      <canvas id="tileEdit" width="256" height="256" style="width:100%;border:1px solid var(--line);cursor:crosshair;background:#000"></canvas>
    </div>
    <div class="sec"><h2>COLOR · FILA</h2>
      <div class="hint">TMS9918A: 1 par ink/paper por fila de 8px.</div>
      <div class="row" style="margin-top:6px"><label>INK</label><div class="pal" id="palInk" style="flex:1"></div></div>
      <div class="row"><label>PAPER</label><div class="pal" id="palPaper" style="flex:1"></div></div>
      <div class="hint" id="rowHint">Editá pixel a pixel; la fila tocada usa INK/PAPER actuales.</div>
    </div>`;
  wireRoomSelector();
  document.querySelectorAll('#bankTabs .banktab').forEach(t =>
    t.onclick = () => { STATE.bank = +t.dataset.b; viewTiles(); });
  buildTileset(room);
  buildPalettes();
  selectTile(tileEditState.idx);
}

function buildTileset(room) {
  const host = document.getElementById('tileset');
  host.innerHTML = '';
  for (let i = 0; i < 256; i++) {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const cc = c.getContext('2d');
    const img = cc.createImageData(8, 8);
    renderTileTo(img, 0, 0, room.tiles[STATE.bank][i]);
    cc.putImageData(img, 0, 0);
    if (i === tileEditState.idx) c.classList.add('on');
    c.title = '0x' + i.toString(16);
    c.onclick = () => selectTile(i);
    host.appendChild(c);
  }
}

function buildPalettes() {
  for (const [host, key, def] of [['palInk', 'selColorInk', 0xF], ['palPaper', 'selColorPaper', 0x1]]) {
    const h = document.getElementById(host); h.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('div');
      s.className = 'sw' + (STATE[key] === i ? ' on' : '');
      s.style.background = palCss(i);
      s.onclick = () => { STATE[key] = i; buildPalettes(); };
      h.appendChild(s);
    }
  }
}

function selectTile(idx) {
  tileEditState.idx = idx; STATE.selTile = idx;
  document.getElementById('tHex').textContent = idx.toString(16).toUpperCase().padStart(2, '0');
  drawTileEditor();
  document.querySelectorAll('#tileset canvas').forEach((c, i) =>
    c.classList.toggle('on', i === idx));
}

function drawTileEditor() {
  const room = curRoom();
  const tile = room.tiles[STATE.bank][tileEditState.idx];
  const ed = document.getElementById('tileEdit');
  const ec = ed.getContext('2d');
  const px = ed.width / 8;
  ec.clearRect(0, 0, ed.width, ed.height);
  const pal = ASSETS.palette;
  for (let r = 0; r < 8; r++) {
    const pat = tile.pattern[r], col = tile.color[r];
    const ink = pal[(col >> 4) & 0xF], paper = pal[col & 0xF];
    for (let b = 0; b < 8; b++) {
      const on = (pat >> (7 - b)) & 1;
      const c = on ? ink : paper;
      ec.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${c[3] === 0 ? 1 : c[3] / 255})`;
      if (c[3] === 0) ec.fillStyle = '#000';
      ec.fillRect(b * px, r * px, px, px);
    }
  }
  // grid
  ec.strokeStyle = 'rgba(0,240,255,.15)'; ec.lineWidth = 1;
  for (let i = 0; i <= 8; i++) {
    ec.beginPath(); ec.moveTo(i * px, 0); ec.lineTo(i * px, ed.height); ec.stroke();
    ec.beginPath(); ec.moveTo(0, i * px); ec.lineTo(ed.width, i * px); ec.stroke();
  }
  ed.onmousedown = ed.onmousemove = (e) => {
    if (e.buttons !== 1) return;
    const rect = ed.getBoundingClientRect();
    const b = Math.floor((e.clientX - rect.left) / rect.width * 8);
    const r = Math.floor((e.clientY - rect.top) / rect.height * 8);
    if (b < 0 || b > 7 || r < 0 || r > 7) return;
    // pintar pixel: set bit + asignar color de fila a INK/PAPER actuales
    tile.pattern[r] |= (1 << (7 - b));
    tile.color[r] = (STATE.selColorInk << 4) | STATE.selColorPaper;
    drawTileEditor(); refreshTilesetCell(tileEditState.idx);
  };
  ed.oncontextmenu = (e) => {
    e.preventDefault();
    const rect = ed.getBoundingClientRect();
    const b = Math.floor((e.clientX - rect.left) / rect.width * 8);
    const r = Math.floor((e.clientY - rect.top) / rect.height * 8);
    if (b < 0 || b > 7 || r < 0 || r > 7) return;
    tile.pattern[r] &= ~(1 << (7 - b));  // borrar pixel
    drawTileEditor(); refreshTilesetCell(tileEditState.idx);
  };
}

function refreshTilesetCell(idx) {
  const room = curRoom();
  const cells = document.querySelectorAll('#tileset canvas');
  if (!cells[idx]) return;
  const cc = cells[idx].getContext('2d');
  const img = cc.createImageData(8, 8);
  renderTileTo(img, 0, 0, room.tiles[STATE.bank][idx]);
  cc.putImageData(img, 0, 0);
}

/* ==========================================================================
 * VISTA: EDITOR DE MAPAS (pintar name table con tiles)
 * ======================================================================== */
function viewMap() {
  Engine.stop();
  document.getElementById('fMode').textContent = 'EDITOR MAPAS';
  const room = curRoom();
  left.innerHTML = roomSelectorHtml() + `
    <div class="sec"><h2>PINCEL</h2>
      <div class="hint">Tile activo: 0x<span id="brushHex">${STATE.selTile.toString(16)}</span><br>
      Click izq: pintar · der: borrar (0x00)</div>
      <canvas id="brushPrev" width="64" height="64" style="margin-top:8px;border:1px solid var(--line);background:#000"></canvas>
    </div>
    <div class="sec"><h2>PALETA DE TILES</h2>
      <div class="tilegrid" id="mapTiles"></div>
    </div>`;
  right.innerHTML = `<div class="sec"><h2>INFO SALA</h2>
    <div class="hint">${room.name}<br>32×24 celdas · ${uniqueTiles(room).length} tiles únicos<br>
    Fuente: ${room.source || '—'}</div></div>
    <div class="sec"><h2>HERRAMIENTAS</h2>
    <button class="btn" id="btnFill">⬛ Rellenar con tile</button>
    <button class="btn" id="btnClear">▢ Limpiar sala (0x00)</button></div>`;
  wireRoomSelector();
  buildMapTilePalette(room);
  drawMapBrushPrev();

  // render escalado + grilla + edición
  const s = 3;
  stage.width = SCREEN.W * s; stage.height = SCREEN.H * s;
  drawMapCanvas(s);

  let painting = false, erasing = false;
  const paintAt = (e) => {
    const rect = stage.getBoundingClientRect();
    const col = Math.floor((e.clientX - rect.left) / rect.width * SCREEN.COLS);
    const row = Math.floor((e.clientY - rect.top) / rect.height * SCREEN.ROWS);
    if (col < 0 || row < 0 || col >= SCREEN.COLS || row >= SCREEN.ROWS) return;
    room.nametable[row][col] = erasing ? 0x00 : STATE.selTile;
    drawMapCanvas(s);
    document.getElementById('fCur').textContent = `col${col} row${row}`;
  };
  stage.onmousedown = (e) => { painting = true; erasing = (e.button === 2); paintAt(e); };
  stage.onmousemove = (e) => { if (painting) paintAt(e); };
  window.addEventListener('mouseup', () => painting = false);
  stage.oncontextmenu = (e) => e.preventDefault();
}

function drawMapCanvas(s) {
  const room = curRoom();
  const off = document.createElement('canvas');
  off.width = SCREEN.W; off.height = SCREEN.H;
  renderRoom(off.getContext('2d'), room);
  sctx.imageSmoothingEnabled = false;
  sctx.clearRect(0, 0, stage.width, stage.height);
  sctx.drawImage(off, 0, 0, stage.width, stage.height);
  // grilla
  sctx.strokeStyle = 'rgba(0,240,255,.12)';
  for (let c = 0; c <= SCREEN.COLS; c++) { sctx.beginPath(); sctx.moveTo(c * 8 * s, 0); sctx.lineTo(c * 8 * s, stage.height); sctx.stroke(); }
  for (let r = 0; r <= SCREEN.ROWS; r++) { sctx.beginPath(); sctx.moveTo(0, r * 8 * s); sctx.lineTo(stage.width, r * 8 * s); sctx.stroke(); }
  // marcar zona HUD (3 filas)
  sctx.fillStyle = 'rgba(255,179,71,.06)';
  sctx.fillRect(0, 0, stage.width, 3 * 8 * s);
}

function buildMapTilePalette(room) {
  const host = document.getElementById('mapTiles'); host.innerHTML = '';
  uniqueTiles(room).forEach(idx => {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const cc = c.getContext('2d'); const img = cc.createImageData(8, 8);
    renderTileTo(img, 0, 0, room.tiles[0][idx]); cc.putImageData(img, 0, 0);
    if (idx === STATE.selTile) c.classList.add('on');
    c.title = '0x' + idx.toString(16);
    c.onclick = () => { STATE.selTile = idx; buildMapTilePalette(room); drawMapBrushPrev(); document.getElementById('brushHex').textContent = idx.toString(16); };
    host.appendChild(c);
  });
}
function drawMapBrushPrev() {
  const room = curRoom();
  const c = document.getElementById('brushPrev'); if (!c) return;
  const cc = c.getContext('2d'); cc.imageSmoothingEnabled = false;
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = 8;
  const img = tmp.getContext('2d').createImageData(8, 8);
  renderTileTo(img, 0, 0, room.tiles[0][STATE.selTile]);
  tmp.getContext('2d').putImageData(img, 0, 0);
  cc.clearRect(0, 0, 64, 64); cc.drawImage(tmp, 0, 0, 64, 64);
}

/* ==========================================================================
 * VISTA: EDITOR DE ENTIDADES (sprites/objetos de la sala)
 * ======================================================================== */
function viewEnt() {
  Engine.stop();
  document.getElementById('fMode').textContent = 'EDITOR ENTIDADES';
  const room = curRoom();
  if (!room.entities) {
    room.entities = room.sprites
      .filter(sp => sp.y < 192 && sp.y > 16 && sp.color !== 0)
      .map((sp, i) => ({ id: i + 1, type: 'enemy', x: sp.x, y: sp.y, spriteIdx: undefined, color: sp.color }));
  }
  if (STATE.entEditMode === undefined) STATE.entEditMode = 'type';  // 'type' | 'object'

  left.innerHTML = roomSelectorHtml() + `
    <div class="sec">
      <div style="display:flex;gap:4px;margin-bottom:8px">
        <button class="btn ${STATE.entEditMode === 'type' ? '' : ''}" id="modeType"
          style="flex:1;${STATE.entEditMode === 'type' ? 'background:var(--accent);color:#000' : ''}">Por tipo</button>
        <button class="btn" id="modeObj"
          style="flex:1;${STATE.entEditMode === 'object' ? 'background:var(--accent);color:#000' : ''}">Objeto</button>
      </div>
      <div id="entLeftPanel"></div>
    </div>`;
  right.innerHTML = `<div class="sec"><h2 id="propsTitle">COMPORTAMIENTO POR TIPO</h2>
    <div id="entProps"></div></div>`;
  wireRoomSelector();

  document.getElementById('modeType').onclick = () => { STATE.entEditMode = 'type'; viewEnt(); };
  document.getElementById('modeObj').onclick = () => { STATE.entEditMode = 'object'; viewEnt(); };

  const s = 3;
  stage.width = SCREEN.W * s; stage.height = SCREEN.H * s;
  drawEntCanvas(s);

  if (STATE.entEditMode === 'type') {
    buildTypePanel();
  } else {
    document.getElementById('entLeftPanel').innerHTML =
      `<h2>COLOCAR EN EL MAPA</h2>
       <div class="hint" style="margin-bottom:6px">Elegí una herramienta y hacé
       click en el mapa. "Mover" arrastra el objeto seleccionado.</div>
       <div id="entTools" style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px"></div>
       <h2>ENTIDADES (${room.entities.length})</h2><div id="entList"></div>`;
    // herramientas: mover + un botón por tipo para colocar
    const tools = [['move', '✋ Mover'], ['enemy', '+ enemy'], ['key', '+ key'],
                   ['door', '+ door'], ['collectible', '+ collect.'], ['object', '+ object']];
    if (STATE.entTool === undefined) STATE.entTool = 'move';
    document.getElementById('entTools').innerHTML = tools.map(([t, lbl]) =>
      `<button class="btn entTool" data-tool="${t}" style="flex:0 0 auto;font-size:11px;padding:4px 8px;${STATE.entTool === t ? 'background:var(--accent);color:#000' : ''}">${lbl}</button>`).join('');
    document.querySelectorAll('.entTool').forEach(b => {
      b.onclick = () => { STATE.entTool = b.dataset.tool; viewEnt(); };
    });
    buildEntList(room);
    document.getElementById('entProps').innerHTML = STATE.selEntity
      ? '' : '<div class="hint">Seleccioná una entidad de la lista, o usá una herramienta para colocar.</div>';
    if (STATE.selEntity) {
      const e = room.entities.find(x => x.id === STATE.selEntity);
      if (e) selectEnt(e);
    }
  }

  stage.onmousedown = (ev) => {
    if (STATE.entEditMode !== 'object') return;
    const rect = stage.getBoundingClientRect();
    const px = Math.round((ev.clientX - rect.left) / rect.width * SCREEN.W);
    const py = Math.round((ev.clientY - rect.top) / rect.height * SCREEN.H);
    const col = Math.max(0, Math.min(29, (px / 8) | 0));
    const row = Math.max(0, Math.min(23, (py / 8) | 0));

    if (STATE.entTool && STATE.entTool !== 'move') {
      // COLOCAR: crear un objeto nuevo del tipo elegido en la celda clickeada
      const e = {
        id: Date.now() % 100000, type: STATE.entTool,
        col, row, x: col * 8, y: row * 8,
        spriteIdx: STATE.entTool === 'enemy' ? 24 : undefined,
      };
      room.entities.push(e);
      STATE.selEntity = e.id;
      buildEntList(room); drawEntCanvas(3); selectEnt(e);
    } else {
      // MOVER: ¿clickeó sobre una entidad? seleccionarla. Si ya hay una, moverla.
      const hit = (room.entities || []).find(en =>
        col >= (en.col ?? (en.x / 8 | 0)) - 1 && col <= (en.col ?? (en.x / 8 | 0)) + 2 &&
        row >= (en.row ?? (en.y / 8 | 0)) - 1 && row <= (en.row ?? (en.y / 8 | 0)) + 2);
      if (hit && hit.id !== STATE.selEntity) {
        STATE.selEntity = hit.id; buildEntList(room); selectEnt(hit); drawEntCanvas(3);
      } else {
        const sel = room.entities.find(en => en.id === STATE.selEntity);
        if (sel) {
          sel.col = col; sel.row = row; sel.x = col * 8; sel.y = row * 8;
          drawEntCanvas(3); selectEnt(sel);
        }
      }
    }
  };
}

// Panel de edición POR TIPO: ajustás el comportamiento de un tipo y se aplica
// a TODOS los objetos de ese tipo en todas las salas.
function buildTypePanel() {
  const room = curRoom();
  // contar objetos por tipo en esta sala
  const counts = {};
  (room.entities || []).forEach(e => counts[e.type] = (counts[e.type] || 0) + 1);
  const types = ['enemy', 'key', 'door', 'collectible', 'object'];

  document.getElementById('entLeftPanel').innerHTML = `<h2>TIPOS</h2>` +
    types.map(t => {
      const n = counts[t] || 0;
      const on = (STATE.selType || 'enemy') === t;
      return `<div class="ent ${on ? 'on' : ''}" data-type="${t}">
        <b style="color:var(--gold)">${t}</b><br><span style="color:var(--dim)">${n} en esta sala</span></div>`;
    }).join('');

  document.querySelectorAll('#entLeftPanel .ent').forEach(d => {
    d.onclick = () => { STATE.selType = d.dataset.type; buildTypePanel(); };
  });

  const type = STATE.selType || 'enemy';
  const defs = (typeof Engine !== 'undefined' && Engine.typeDefaults) ? Engine.typeDefaults : {};
  const bh = Object.assign({}, defs[type] || {});
  const selOpt = (id, val, opts) => `<select id="${id}">${opts.map(o =>
    `<option value="${o[0]}" ${String(o[0]) === String(val) ? 'selected' : ''}>${o[1]}</option>`).join('')}</select>`;

  document.getElementById('propsTitle').textContent = 'COMPORTAMIENTO · ' + type.toUpperCase();
  document.getElementById('entProps').innerHTML = `
    <div class="hint" style="margin-bottom:8px">Estos valores se aplican a <b>todos</b>
    los "${type}" del juego.</div>
    <div class="row"><label>Movimiento</label>${selOpt('tMove', bh.move,
      [['static', 'estático'], ['patrol', 'patrulla'], ['fly', 'vuela'], ['bounce', 'rebota']])}</div>
    <div class="row mv"><label>Eje</label>${selOpt('tAxis', bh.axis || 'horizontal',
      [['horizontal', 'horizontal'], ['vertical', 'vertical']])}</div>
    <div class="row mv"><label>Velocidad</label><input id="tSpeed" type="number" step="0.1" value="${bh.speed ?? 0.8}"></div>
    <div class="row mv"><label>Rango (celdas)</label><input id="tRange" type="number" min="0" value="${bh.range ?? 0}"></div>
    <div class="row"><label>Al tocar</label>${selOpt('tTouch', bh.onTouch,
      [['nothing', 'nada'], ['kill', 'mata al jugador'], ['collect', 'se recoge'], ['exit', 'salida/puerta']])}</div>
    <div class="row tc-pts"><label>Puntos</label><input id="tPts" type="number" value="${bh.points ?? 0}"></div>
    <div class="row tc-keys"><label>Llaves req.</label><input id="tKeys" type="number" min="0" value="${bh.requiresKeys ?? 1}"></div>`;

  const toggle = () => {
    const moving = document.getElementById('tMove').value !== 'static';
    const tc = document.getElementById('tTouch').value;
    document.querySelectorAll('#entProps .mv').forEach(r => r.style.display = moving ? '' : 'none');
    document.querySelector('#entProps .tc-pts').style.display = (tc === 'collect') ? '' : 'none';
    document.querySelector('#entProps .tc-keys').style.display = (tc === 'exit') ? '' : 'none';
  };
  const upd = () => {
    const props = {
      move: document.getElementById('tMove').value,
      axis: document.getElementById('tAxis').value,
      speed: +document.getElementById('tSpeed').value,
      range: +document.getElementById('tRange').value,
      onTouch: document.getElementById('tTouch').value,
      points: +document.getElementById('tPts').value,
      requiresKeys: +document.getElementById('tKeys').value,
      lethal: document.getElementById('tTouch').value === 'kill',
    };
    Engine.setTypeBehavior(type, props);
    // persistir en assets para export/import
    if (!ASSETS.typeBehaviors) ASSETS.typeBehaviors = {};
    ASSETS.typeBehaviors[type] = props;
    toggle();
  };
  toggle();
  ['tMove', 'tAxis', 'tSpeed', 'tRange', 'tTouch', 'tPts', 'tKeys'].forEach(id => {
    const el = document.getElementById(id); if (el) { el.onchange = upd; el.oninput = upd; }
  });
}

// aplica los comportamientos por tipo guardados en assets al engine
function applyTypeBehaviors() {
  if (ASSETS && ASSETS.typeBehaviors && typeof Engine !== 'undefined') {
    for (const [type, props] of Object.entries(ASSETS.typeBehaviors)) {
      Engine.setTypeBehavior(type, props);
    }
  }
}

function buildEntList(room) {
  const host = document.getElementById('entList'); host.innerHTML = '';
  room.entities.forEach(e => {
    const d = document.createElement('div');
    d.className = 'ent' + (e.id === STATE.selEntity ? ' on' : '');
    const spr = (typeof e.spriteIdx === 'number') ? `spr#${e.spriteIdx}` : 'sin sprite';
    d.innerHTML = `<b style="color:var(--gold)">#${e.id}</b> ${e.type}<br><span style="color:var(--dim)">x${e.x} y${e.y} · ${spr}</span>`;
    d.onclick = () => { STATE.selEntity = e.id; buildEntList(room); selectEnt(e); drawEntCanvas(3); };
    host.appendChild(d);
  });
}

function selectEnt(e) {
  const host = document.getElementById('entProps');
  const bankN = (ASSETS.sprite_bank || []).length;
  // comportamiento efectivo (default del tipo + override actual)
  const defs = (typeof Engine !== 'undefined' && Engine.typeDefaults) ? Engine.typeDefaults : {};
  const bh = Object.assign({}, defs[e.type] || {}, e.behavior || {});

  const sel = (id, val, opts) => `<select id="${id}">${opts.map(o =>
    `<option value="${o[0]}" ${String(o[0]) === String(val) ? 'selected' : ''}>${o[1]}</option>`).join('')}</select>`;

  host.innerHTML = `
    <div class="row"><label>Tipo</label>${sel('epType', e.type,
      [['enemy', 'enemy'], ['key', 'key'], ['door', 'door'], ['collectible', 'collectible'], ['object', 'object'], ['player', 'player']])}</div>
    <div style="color:var(--gold);font-size:11px;margin-bottom:4px">POSICIÓN</div>
    <div class="row"><label>Columna (0-29)</label><input id="epCol" type="number" min="0" max="29" value="${e.col ?? Math.round((e.x - 8) / 8)}"></div>
    <div class="row"><label>Fila (3-23)</label><input id="epRow" type="number" min="3" max="23" value="${e.row ?? Math.round((e.y - 31) / 8)}"></div>
    <div class="hint" id="epPxInfo" style="margin-bottom:6px"></div>
    <div class="row"><label>Sprite</label><input id="epS" type="number" min="-1" max="${bankN - 1}" value="${e.spriteIdx ?? -1}"></div>
    <canvas id="epPrev" width="64" height="64" style="border:1px solid var(--line);background:#000;margin-bottom:8px"></canvas>

    <div style="border-top:1px solid var(--line);margin:6px 0;padding-top:6px">
      <div style="color:var(--gold);font-size:11px;margin-bottom:4px">COMPORTAMIENTO</div>
      <div class="row"><label>Movimiento</label>${sel('bhMove', bh.move,
        [['static', 'estático'], ['patrol', 'patrulla'], ['fly', 'vuela'], ['bounce', 'rebota']])}</div>
      <div class="row mv"><label>Eje</label>${sel('bhAxis', bh.axis || 'horizontal',
        [['horizontal', 'horizontal'], ['vertical', 'vertical']])}</div>
      <div class="row mv"><label>Velocidad</label><input id="bhSpeed" type="number" step="0.1" value="${bh.speed ?? 0.8}"></div>
      <div class="row mv"><label>Rango (celdas)</label><input id="bhRange" type="number" min="0" value="${bh.range ?? 0}"></div>
      <div class="row"><label>Al tocar</label>${sel('bhTouch', bh.onTouch,
        [['nothing', 'nada'], ['kill', 'mata al jugador'], ['collect', 'se recoge'], ['exit', 'salida/puerta']])}</div>
      <div class="row tc-pts"><label>Puntos</label><input id="bhPts" type="number" value="${bh.points ?? 0}"></div>
      <div class="row tc-keys"><label>Llaves req.</label><input id="bhKeys" type="number" min="0" value="${bh.requiresKeys ?? 1}"></div>
    </div>
    <button class="btn" id="epReset" style="margin-bottom:4px">↺ Volver al default del tipo</button>
    <button class="btn danger" id="epDel">✕ Eliminar entidad</button>`;

  const colors = { enemy: 0x08, key: 0x0B, door: 0x07, collectible: 0x0D, object: 0x06, player: 0x07 };
  const drawPrev = () => {
    const c = document.getElementById('epPrev'), cc = c.getContext('2d');
    cc.clearRect(0, 0, 64, 64); cc.imageSmoothingEnabled = false;
    const idx = +document.getElementById('epS').value;
    const bank = ASSETS.sprite_bank;
    if (bank && bank[idx]) {
      const tmp = document.createElement('canvas'); tmp.width = tmp.height = 16;
      const t = tmp.getContext('2d');
      const col = ASSETS.palette[colors[document.getElementById('epType').value] || 0x07];
      t.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      for (let r = 0; r < 16; r++) for (let x = 0; x < 16; x++)
        if ((bank[idx].rows[r] >> (15 - x)) & 1) t.fillRect(x, r, 1, 1);
      cc.drawImage(tmp, 0, 0, 64, 64);
    }
  };

  const toggleRows = () => {
    const mv = document.getElementById('bhMove').value;
    const tc = document.getElementById('bhTouch').value;
    const moving = (mv !== 'static');
    host.querySelectorAll('.mv').forEach(r => r.style.display = moving ? '' : 'none');
    document.querySelector('.tc-pts').style.display = (tc === 'collect') ? '' : 'none';
    document.querySelector('.tc-keys').style.display = (tc === 'exit') ? '' : 'none';
  };

  const upd = () => {
    e.type = document.getElementById('epType').value;
    // posición precisa por columna/fila (la fuente de verdad)
    const col = Math.max(0, Math.min(29, +document.getElementById('epCol').value));
    const row = Math.max(3, Math.min(23, +document.getElementById('epRow').value));
    e.col = col; e.row = row;
    e.x = col * 8 + 8;   // mismo offset que el motor (ORIGIN_OFFSET)
    e.y = row * 8 + 31;
    const px = document.getElementById('epPxInfo');
    if (px) px.textContent = `pixel: x=${e.x} y=${e.y}`;
    const si = +document.getElementById('epS').value;
    e.spriteIdx = si >= 0 ? si : undefined;
    // guardar comportamiento como override del objeto
    e.behavior = {
      move: document.getElementById('bhMove').value,
      axis: document.getElementById('bhAxis').value,
      speed: +document.getElementById('bhSpeed').value,
      range: +document.getElementById('bhRange').value,
      onTouch: document.getElementById('bhTouch').value,
      points: +document.getElementById('bhPts').value,
      requiresKeys: +document.getElementById('bhKeys').value,
      lethal: document.getElementById('bhTouch').value === 'kill',
    };
    toggleRows(); buildEntList(curRoom()); drawEntCanvas(3); drawPrev();
  };

  drawPrev(); toggleRows();
  drawPrev(); toggleRows();
  // mostrar info de pixel inicial sin alterar la entidad
  const pxEl = document.getElementById('epPxInfo');
  if (pxEl) pxEl.textContent = `pixel: x=${e.x} y=${e.y}`;
  ['epType', 'epCol', 'epRow', 'epS', 'bhMove', 'bhAxis', 'bhSpeed', 'bhRange', 'bhTouch', 'bhPts', 'bhKeys'].forEach(id => {
    const el = document.getElementById(id); if (el) { el.onchange = upd; el.oninput = upd; }
  });
  document.getElementById('epReset').onclick = () => {
    delete e.behavior; STATE.selEntity = e.id; buildEntList(curRoom()); selectEnt(e); drawEntCanvas(3);
    toast('Comportamiento reseteado al default de "' + e.type + '"');
  };
  document.getElementById('epDel').onclick = () => {
    const room = curRoom();
    room.entities = room.entities.filter(x => x.id !== e.id);
    STATE.selEntity = null; buildEntList(room); drawEntCanvas(3);
    host.innerHTML = '<div class="hint">Entidad eliminada.</div>';
  };
}

function drawEntCanvas(s) {
  const room = curRoom();
  const off = document.createElement('canvas');
  off.width = SCREEN.W; off.height = SCREEN.H;
  renderRoom(off.getContext('2d'), room);
  sctx.imageSmoothingEnabled = false;
  sctx.clearRect(0, 0, stage.width, stage.height);
  sctx.drawImage(off, 0, 0, stage.width, stage.height);
  const bank = ASSETS.sprite_bank;
  const colors = { enemy: 0x08, key: 0x0B, door: 0x07, collectible: 0x0D, trap: 0x06, player: 0x07 };
  (room.entities || []).forEach(e => {
    const sel = e.id === STATE.selEntity;
    // dibujar sprite si tiene
    if (bank && typeof e.spriteIdx === 'number' && bank[e.spriteIdx]) {
      const col = ASSETS.palette[(e.color ?? colors[e.type]) & 0xF];
      sctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      const rows = bank[e.spriteIdx].rows;
      for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++)
        if ((rows[r] >> (15 - c)) & 1) sctx.fillRect((e.x + c) * s, (e.y + r) * s, s, s);
    }
    sctx.strokeStyle = sel ? '#ffd23f' : '#00f0ff';
    sctx.lineWidth = sel ? 3 : 1.5;
    sctx.strokeRect(e.x * s, e.y * s, 16 * s, 16 * s);
    sctx.fillStyle = sel ? '#ffd23f' : '#00f0ff';
    sctx.font = `${11}px monospace`;
    sctx.fillText(e.type, e.x * s, e.y * s - 3);
  });
}

/* ==========================================================================
 * VISTA: EMULADOR (fiel) — ejecuta la ROM real con el core Z80
 * ======================================================================== */
let _romLoaded = false;
function loadRomFromEmbed() {
  const b64 = document.getElementById('embedded-rom').textContent.trim();
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return bin;
}

function viewEmu() {
  Engine.stop();
  document.getElementById('fMode').textContent = 'EMULADOR';
  left.innerHTML = `
    <div class="sec"><h2>EMULACIÓN MSX1</h2>
      <div class="hint">Ejecutando la ROM original en un emulador propio
      (Z80 + VDP TMS9918A + PSG). Fidelidad bit a bit.</div>
    </div>
    <div class="sec"><h2>CONTROLES</h2>
      <div class="hint">← ↑ → ↓ / WASD — mover<br>Espacio / Z — acción (fire)<br>
      Hacé click en la pantalla para capturar el teclado y activar el audio.</div>
    </div>
    <div class="sec"><h2>AUDIO</h2>
      <button class="btn" id="emuSound">🔊 Activar / probar sonido</button>
      <div class="hint">El PSG (AY-3-8910) suena vía Web Audio. El sonido se activa
      al primer click. The Castle genera efectos durante el juego (saltos, items);
      usá este botón para probar que el audio funciona.</div>
    </div>
    <div class="sec">
      <button class="btn" id="emuRestart">↻ Reiniciar (reset)</button>
      <button class="btn" id="emuPause">⏸ Pausar / Reanudar</button>
      <div class="hint" id="emuStat" style="margin-top:6px"></div>
    </div>
    <div class="sec"><h2>PUENTE → EDITOR</h2>
      <button class="btn" id="emuCapture">⤓ Capturar pantalla actual</button>
      <button class="btn" id="emuAutoGame">▶ Ir al juego + capturar (auto)</button>
      <button class="btn" id="emuCastle">🏰 Capturar castillo completo</button>
      <div class="hint">"Capturar pantalla actual" toma lo que se ve ahora.
      "Ir al juego" avanza la intro automáticamente y captura la primera sala.
      "Castillo completo" recorre todas las salas y las agrega de una.</div>
    </div>`;
  right.innerHTML = `
    <div class="sec"><h2>ESTADO</h2>
      <div class="hint" id="emuRegs">iniciando…</div>
    </div>
    <div class="sec"><h2>GRÁFICOS</h2>
      <div class="hint">El VDP es propio: más adelante el editor podrá inyectar
      tiles/sprites modificados a la VRAM emulada (modo "gráficos mejorados").</div>
    </div>`;

  // preparar canvas grande
  stage.width = SCREEN.W * 3; stage.height = SCREEN.H * 3;

  // cargar ROM una sola vez
  if (!_romLoaded) {
    try {
      Emulator.load(loadRomFromEmbed());
      _romLoaded = true;
    } catch (e) {
      document.getElementById('emuStat').innerHTML =
        '<span style="color:var(--red)">Error cargando ROM: ' + e.message + '</span>';
      return;
    }
  }
  Emulator.attach(stage, 3);
  Emulator.start();

  // foco para teclado
  stage.tabIndex = 0;
  stage.style.outline = 'none';
  stage.onclick = () => {
    stage.focus();
    const msx = Emulator.getMsx();
    if (msx && msx.psg && msx.psg.initAudio) { msx.psg.initAudio(); msx.psg.resume(); }
  };
  stage.focus();

  document.getElementById('emuSound').onclick = () => {
    const msx = Emulator.getMsx();
    if (!msx || !msx.psg) { toast('Emulador no listo'); return; }
    const psg = msx.psg;
    psg.initAudio(); psg.resume();
    // beep de prueba: tono ~660Hz en canal A por 220ms
    const tp = Math.round(1789772.5 / (16 * 660));
    psg.selectReg(0); psg.writeData(tp & 0xFF);
    psg.selectReg(1); psg.writeData((tp >> 8) & 0x0F);
    psg.selectReg(7); psg.writeData(0xFE);   // canal A tono on
    psg.selectReg(8); psg.writeData(15);     // volumen
    toast('Sonido activado ♪');
    setTimeout(() => { psg.selectReg(8); psg.writeData(0); }, 220);  // apagar
  };

  document.getElementById('emuRestart').onclick = () => {
    Emulator.stop(); Emulator.load(loadRomFromEmbed());
    Emulator.attach(stage, 3); Emulator.start(); toast('Reset');
  };
  let paused = false;
  document.getElementById('emuPause').onclick = () => {
    paused = !paused;
    if (paused) Emulator.stop(); else Emulator.start();
    toast(paused ? 'Pausado' : 'Reanudado');
  };

  // PUENTE: capturar la pantalla viva del emulador como sala editable
  document.getElementById('emuCapture').onclick = () => {
    const n = 'emu_' + (ASSETS.rooms.length);
    const room = Emulator.captureRoom(n);
    if (!room) { toast('Emulador no listo'); return; }
    ASSETS.rooms.push(room);
    STATE.roomIdx = ASSETS.rooms.length - 1;
    toast('Capturada como "' + n + '" — abrila en MAPAS/TILES/ENTIDADES');
  };
  // PUENTE: capturar todo el castillo
  document.getElementById('emuCastle').onclick = () => {
    toast('Recorriendo el castillo… (puede tardar unos segundos)');
    Emulator.stop();
    setTimeout(() => {
      const rooms = Emulator.captureCastle();
      const names = new Set(ASSETS.rooms.map(r => r.name));
      let added = 0;
      for (const r of rooms) {
        if (!names.has(r.name)) { ASSETS.rooms.push(r); added++; }
      }
      toast('Castillo capturado: ' + added + ' salas agregadas (' + ASSETS.rooms.length + ' totales)');
      Emulator.attach(stage, 3); Emulator.start();
    }, 50);
  };
  // PUENTE AUTO: avanzar la intro y capturar la primera sala jugable
  document.getElementById('emuAutoGame').onclick = () => {
    toast('Avanzando la intro…');
    Emulator.stop();
    setTimeout(() => {
      const ok = Emulator.reachGameplay(1200);
      const n = ok ? ('game_' + ASSETS.rooms.length) : ('emu_' + ASSETS.rooms.length);
      const room = Emulator.captureRoom(n);
      if (room) {
        ASSETS.rooms.push(room);
        STATE.roomIdx = ASSETS.rooms.length - 1;
        toast(ok ? ('Sala de juego capturada: "' + n + '" (' + room.entities.length + ' entidades)')
                 : 'No llegó al juego; capturé la pantalla actual');
      }
      Emulator.attach(stage, 3); Emulator.start();
    }, 50);
  };

  // actualizar stats periódicamente
  if (window._emuStatTimer) clearInterval(window._emuStatTimer);
  window._emuStatTimer = setInterval(() => {
    if (STATE.view !== 'emu') return;
    const msx = Emulator.getMsx(); if (!msx) return;
    const st = msx.cpu.getState();
    const vdp = Emulator.getVdp();
    document.getElementById('emuStat').textContent =
      `frame ${Emulator.getFrameCount()} · PC 0x${st.pc.toString(16)}`;
    document.getElementById('emuRegs').innerHTML =
      `PC: 0x${st.pc.toString(16)}<br>SP: 0x${st.sp.toString(16)}<br>` +
      `A: 0x${st.a.toString(16)} HL: 0x${((st.h << 8) | st.l).toString(16)}<br>` +
      `VDP reg1: 0x${vdp.regs[1].toString(16)} (display ${(vdp.regs[1] & 0x40) ? 'ON' : 'off'})`;
  }, 200);
}


function exportAssets() {
  const blob = new Blob([JSON.stringify(ASSETS)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'assets.json';
  a.click();
  toast('assets.json exportado');
}
function importAssets(file) {
  const fr = new FileReader();
  fr.onload = () => { try { ASSETS = JSON.parse(fr.result); STATE.roomIdx = 0; render(); toast('assets cargado'); } catch (err) { toast('JSON inválido'); } };
  fr.readAsText(file);
}

/* ==========================================================================
 * ROUTER DE VISTAS
 * ======================================================================== */
function render() {
  document.getElementById('fRoom').textContent = curRoom().name;
  stage.width = SCREEN.W * STATE.scale; stage.height = SCREEN.H * STATE.scale;
  stage.onmousedown = stage.onmousemove = stage.oncontextmenu = null;
  if (STATE.view !== 'emu') Emulator.stop();
  if (STATE.view === 'emu') viewEmu();
  else if (STATE.view === 'play') viewPlay();
  else if (STATE.view === 'tiles') viewTiles();
  else if (STATE.view === 'map') viewMap();
  else if (STATE.view === 'ent') viewEnt();
}

/* ==========================================================================
 * BOOT
 * ======================================================================== */
async function boot() {
  try { ASSETS = await loadEmbedded(); }
  catch (e) { console.error(e); document.body.innerHTML = '<p style="padding:20px;color:#ff4d57">Error cargando assets embebidos: ' + e.message + '</p>'; return; }

  applyTypeBehaviors();   // aplicar comportamientos por tipo guardados en assets

  // tabs
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.remove('on'));
    t.classList.add('on'); STATE.view = t.dataset.view; render();
  });

  // teclado: al emulador (vista emu) o al motor (vista play)
  window.addEventListener('keydown', e => {
    if (STATE.view === 'emu') {
      Emulator.keydown(e.key);
      if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault();
    } else if (STATE.view === 'play') {
      Engine.keydown(e.key);
      if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault();
    }
  });
  window.addEventListener('keyup', e => {
    if (STATE.view === 'emu') Emulator.keyup(e.key);
    else Engine.keyup(e.key);
  });

  // botones globales export/import en footer
  const f = document.querySelector('footer');
  const exp = document.createElement('span'); exp.innerHTML = '<a href="#" id="lnkExp" style="color:var(--gold)">⤓ exportar</a>'; 
  const imp = document.createElement('span'); imp.innerHTML = '<a href="#" id="lnkImp" style="color:var(--cyan)">⤒ importar</a><input type="file" id="fileImp" accept=".json">';
  f.insertBefore(exp, f.children[3]); f.insertBefore(imp, f.children[4]);
  document.getElementById('lnkExp').onclick = (e) => { e.preventDefault(); exportAssets(); };
  document.getElementById('lnkImp').onclick = (e) => { e.preventDefault(); document.getElementById('fileImp').click(); };
  document.getElementById('fileImp').onchange = (e) => { if (e.target.files[0]) importAssets(e.target.files[0]); };

  render();
}
document.addEventListener('DOMContentLoaded', boot);
