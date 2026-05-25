/* ============================================================================
 * CASTLE FORGE — motor de juego
 * Replica la mecánica de The Castle: el jugador se mueve por una sala basada
 * en tiles, con gravedad y colisión contra tiles sólidos. La lógica está
 * derivada del disasm (sub_40BB movimiento, enemy_can_walk colisión: tile!=0
 * = sólido) pero reescrita limpia para entorno moderno.
 * ========================================================================== */
'use strict';

const Engine = (() => {
  // ===========================================================================
  // ⚙️  COMPORTAMIENTO DEL PERSONAJE
  //
  //  NOTA DE INGENIERÍA INVERSA (ver REVERSE_ENGINEERING.md):
  //  El original (sub_40BB) NO usa física de plataformas: es movimiento por
  //  CELDAS con transición animada (0xEAD6 cuenta 0..0x11) — estilo Lode Runner,
  //  el jugador trepa y camina por una grilla. La colisión real es tile & 0x0A
  //  sobre el tilemap lógico (0xE496, stride 30).
  //
  //  Este motor ofrece DOS modos (movementMode):
  //   - 'platform' : física moderna con gravedad/salto (default, más jugable hoy)
  //   - 'grid'     : fiel al original (caminar/trepar por celdas, sin gravedad)
  // ===========================================================================
  // ===========================================================================
  // 🎛️  COMPORTAMIENTO DE OBJETOS — defaults por tipo, sobreescribibles por
  //     objeto desde el editor. Cada objeto puede tener un campo `behavior`
  //     que pisa estos defaults.
  // ===========================================================================
  const TYPE_DEFAULTS = {
    enemy: {
      move: 'patrol',      // patrol | static | fly | bounce
      axis: 'horizontal',  // horizontal | vertical
      speed: 0.8,          // celdas por tick (grid) / px (platform)
      range: 0,            // 0 = hasta pared; >0 = límite en celdas
      onTouch: 'kill',     // kill | nothing
      lethal: true,
    },
    key: { move: 'static', onTouch: 'collect', points: 100, lethal: false },
    door: { move: 'static', onTouch: 'exit', requiresKeys: 1, lethal: false },
    collectible: { move: 'static', onTouch: 'collect', points: 50, lethal: false },
    object: { move: 'static', onTouch: 'nothing', lethal: false },
    player: { move: 'none', lethal: false },
  };

  // comportamiento efectivo = default del tipo + override del objeto
  function behaviorOf(e) {
    const base = TYPE_DEFAULTS[e.type] || TYPE_DEFAULTS.object;
    return Object.assign({}, base, e.behavior || {});
  }

  // actualiza el comportamiento de TODO un tipo (edición por tipo)
  function setTypeBehavior(type, props) {
    if (!TYPE_DEFAULTS[type]) TYPE_DEFAULTS[type] = {};
    Object.assign(TYPE_DEFAULTS[type], props);
  }

  // Offset constante col/row -> pixel, medido en el emulador (jugador y objetos).
  // x = col*8 + 8 ; y = row*8 + 31. Editable si se afina.
  const ORIGIN_OFFSET = { x: 8, y: 31 };

  const BEHAVIOR = {
    movementMode: 'platform',  // 'platform' | 'grid'
    moveSpeed: 1.6,    // velocidad horizontal (px/frame)
    jumpForce: -5.2,   // impulso de salto
    gravity:   0.35,   // gravedad (modo platform)
    maxFall:   6,
    climbSpeed: 1.2,   // velocidad al trepar (modo grid)
    animSpeed: 0.2,
    boxW:      12, boxH: 14,
    startX:    24, startY: 120,
    passThroughTiles: [0x00],
    hudRows: 3,
  };
  // ===========================================================================

  // ===========================================================================
  // 👾 ENTIDADES DE JUEGO — enemigos, llaves, puertas, etc.
  //     Cada sala define sus entidades (editor de Entidades). El motor les da
  //     vida según su 'type'.
  // ===========================================================================
  let entities = [];      // copia viva de las entidades de la sala
  let game = {
    lives: 4, score: 0, keys: 0, keysNeeded: 1,
    state: 'play',        // play | dead | win
    deathTimer: 0,
    roomTransitions: true, // permitir caminar entre salas
    roomName: '',
    totalKeys: 0,         // llaves totales del castillo (objetivo)
  };

  function loadEntities(room) {
    if (!game._collected) game._collected = {};
    entities = (room.entities || []).map(e => {
      const gid = room.name + ':' + e.id;
      const ent = {
        ...e,
        vx: e.type === 'enemy' ? (e.dir || 1) * (e.speed || 0.8) : 0,
        vy: 0, t: Math.random() * 6.28,
        alive: !game._collected[gid],
        _gid: gid, _anim: Math.random() * 3,
      };
      // ORIGEN CORRECTO: la conversión col/row -> pixel del juego tiene un
      // offset constante medido en el emulador: x = col*8 + 8, y = row*8 + 31.
      // (esto corrige que antes los enemigos quedaban embebidos en las paredes)
      if (ent.col !== undefined && ent.row !== undefined) {
        ent.x = ent.col * 8 + ORIGIN_OFFSET.x;
        ent.y = ent.row * 8 + ORIGIN_OFFSET.y;
      }
      ent.baseY = ent.y;
      return ent;
    });
    if (!game.totalKeys && ASSETS && ASSETS.rooms) {
      game.totalKeys = ASSETS.rooms.reduce((n, r) =>
        n + (r.entities || []).filter(e => e.type === 'key').length, 0);
    }
    game.keysNeeded = game.totalKeys || 1;
  }

  // Reubica una entidad que quedó dentro de una pared a una celda libre cercana.
  // Solo ajusta la fila (no la columna), buscando la celda libre más cercana
  // (arriba o abajo) para que el sprite no quede embebido en pared/techo.
  function settleEntity(e) {
    const col = Math.max(0, Math.min(29, (e.x / 8) | 0));
    let row = Math.max(BEHAVIOR.hudRows, Math.min(23, (e.y / 8) | 0));
    if (!solidCell(col, row)) {
      // ya está libre: ok
    } else {
      // buscar la celda libre más cercana (alternando abajo/arriba)
      let found = -1;
      for (let d = 1; d <= 16; d++) {
        if (row + d <= 22 && !solidCell(col, row + d)) { found = row + d; break; }
        if (row - d >= BEHAVIOR.hudRows && !solidCell(col, row - d)) { found = row - d; break; }
      }
      if (found >= 0) row = found;
    }
    if (e.col !== undefined) e.row = row;   // col se mantiene
    e.x = col * 8; e.y = row * 8;
  }

  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function updateEntities() {
    for (const e of entities) {
      if (!e.alive) continue;
      const bh = behaviorOf(e);
      // avanzar animación del sprite (todos los tipos con varios frames)
      const cfg = TYPE_SPRITES[e.type];
      if (cfg && cfg.fps) e._anim = (e._anim || 0) + cfg.fps;
      // --- movimiento según comportamiento ---
      if (bh.move === 'patrol' || bh.move === 'fly' || bh.move === 'bounce') {
        if (e.col !== undefined && BEHAVIOR.movementMode === 'grid') {
          updateEnemyFaithful(e, bh);
        } else {
          updateEnemyPlatform(e, bh);
        }
      }
      // --- interacción al tocar al jugador ---
      if (rectsOverlap(player.x, player.y, player.w, player.h, e.x, e.y, 14, 14)) {
        if (game.state !== 'play') continue;
        switch (bh.onTouch) {
          case 'kill': playerDie(); break;
          case 'collect':
            if (e.alive) {
              e.alive = false;
              if (e._gid) game._collected[e._gid] = true;
              game.keys += (e.type === 'key' ? 1 : 0);
              game.score += (bh.points || 50);
            }
            break;
          case 'exit':
            // Puerta: con una llave se abre y avanzás; sin llave, bloquea.
            if (game.keys > 0) {
              if (!e._opened) { e._opened = true; game.keys--; game.score += 200; }
              // pasar a la sala siguiente (en la dirección de la puerta, o derecha)
              const dir = e.doorDir || [1, 0];
              if (game.roomTransitions && changeRoom(dir[0], dir[1])) {
                player.x = 2; return;
              }
            }
            break;
          // 'nothing' / 'bounce' -> sin efecto sobre el jugador
        }
      }
    }
  }

  // Movimiento fiel (sub_719D) parametrizado por el comportamiento del objeto.
  function updateEnemyFaithful(e, bh) {
    if (e._dir === undefined) {
      e._dir = (e.flags & 0x02) ? 1 : -1; e._sub = 0;
      e._origin = (bh.axis === 'vertical') ? e.row : e.col;
    }
    e._sub += (bh.speed || 0.8);
    if (e._sub < 1) { e.x = e.col * 8 + ORIGIN_OFFSET.x; e.y = e.row * 8 + ORIGIN_OFFSET.y; return; }
    e._sub = 0;
    const limited = (bh.range || 0) > 0;
    if (bh.axis === 'vertical') {
      const nr = e.row + e._dir;
      const hitRange = limited && Math.abs((nr) - e._origin) > bh.range;
      if (nr < BEHAVIOR.hudRows || nr > 22 || solidCell(e.col, nr) || hitRange) e._dir = -e._dir;
      else e.row = nr;
    } else {
      const nc = e.col + e._dir;
      const hitRange = limited && Math.abs(nc - e._origin) > bh.range;
      if (nc < 0 || nc > 29 || solidCell(nc, e.row) || hitRange) e._dir = -e._dir;
      else e.col = nc;
    }
    e.x = e.col * 8 + ORIGIN_OFFSET.x; e.y = e.row * 8 + ORIGIN_OFFSET.y;
    if (bh.move === 'fly') { e._fz = (e._fz || 0) + 0.15; e.y += Math.sin(e._fz) * 4; }
  }

  function updateEnemyPlatform(e, bh) {
    if (e.vx === undefined) e.vx = (e.dir || 1) * (bh.speed || 0.8);
    const sp = bh.speed || 0.8;
    if (Math.sign(e.vx) !== 0) e.vx = Math.sign(e.vx) * sp;
    const nx = e.x + e.vx;
    if (solidAt(nx + (e.vx > 0 ? 16 : 0), e.y + 14) === false &&
        nx > 0 && nx < SCREEN.W - 16) {
      const footAhead = solidAt(nx + (e.vx > 0 ? 16 : 0), e.y + 18);
      if (footAhead || bh.move === 'fly') e.x = nx; else e.vx = -e.vx;
    } else {
      e.vx = -e.vx;
    }
    if (bh.move === 'fly') { e.t = (e.t || 0) + 0.1; e.y = (e.baseY || e.y) + Math.sin(e.t) * 8; }
  }

  // colisión a nivel de celda (para el movimiento fiel de enemigos)
  function solidCell(col, row) {
    if (col < 0 || col > 29 || row < 0 || row > 23) return true;
    // collision map real del juego si está disponible
    if (room && room.collision && room.collision[row]) {
      return room.collision[row][col] === 1;
    }
    const nt = (room && room.nametable) ? room.nametable : null;
    if (!nt || !nt[row]) return false;
    const tile = nt[row][col] || 0;
    return !passThrough.has(tile);
  }

  function playerDie() {
    if (game.state !== 'play') return;
    game.state = 'dead'; game.deathTimer = 90;
    game.lives--;
  }

  function respawn() {
    player.x = BEHAVIOR.startX; player.y = BEHAVIOR.startY;
    player.vx = player.vy = 0;
    game.state = game.lives > 0 ? 'play' : 'gameover';
  }

  function drawEntities() {
    const s = STATE.scale;
    for (const e of entities) {
      if (!e.alive) continue;
      const sprite = spriteForEntity(e);
      if (sprite) {
        drawSpriteRows(sprite.rows, e.x, e.y, sprite.color, e.vx < 0);
      } else {
        // marcador de color por tipo
        ctx.fillStyle = ({ enemy: '#ff4d57', key: '#ffd23f', door: '#39ff14', collectible: '#ff5fd2' })[e.type] || '#888';
        ctx.fillRect(e.x * s, e.y * s, 14 * s, 14 * s);
      }
    }
  }

  // devuelve {rows,color} para una entidad usando el banco de sprites
  // Sprites por tipo (índices en el sprite_bank). Cada tipo tiene 1+ frames
  // que el motor alterna para animar. Editable.
  const TYPE_SPRITES = {
    enemy:       { frames: [24, 25, 26, 27], color: 0x08, fps: 0.15 },
    key:         { frames: [12], color: 0x0B },
    door:        { frames: [18], color: 0x07 },
    collectible: { frames: [20], color: 0x0D },
    object:      { frames: [17], color: 0x06 },
    player:      { frames: [0, 1, 2, 3], color: 0x07, fps: 0.2 },
  };

  function spriteForEntity(e) {
    const bank = ASSETS.sprite_bank;
    if (!bank) return null;
    // 1) sprite explícito de la entidad
    if (typeof e.spriteIdx === 'number' && bank[e.spriteIdx]) {
      return { rows: bank[e.spriteIdx].rows, color: e.color || 0x07 };
    }
    // 2) sprite por tipo, con animación
    const cfg = TYPE_SPRITES[e.type];
    if (cfg && cfg.frames.length) {
      const fi = cfg.frames.length > 1
        ? (Math.floor(e._anim || 0) % cfg.frames.length) : 0;
      const idx = cfg.frames[fi];
      if (bank[idx]) return { rows: bank[idx].rows, color: cfg.color };
    }
    return null;
  }

  function drawSpriteRows(rows, x, y, colorIdx, flip) {
    const s = STATE.scale;
    const col = ASSETS.palette[colorIdx & 0xF];
    ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
    for (let r = 0; r < 16; r++) {
      const mask = rows[r];
      for (let c = 0; c < 16; c++) {
        if ((mask >> (15 - c)) & 1) {
          const px = flip ? (15 - c) : c;
          ctx.fillRect((x + px) * s, (y + r) * s, s, s);
        }
      }
    }
  }

  function drawHUD() {
    const s = STATE.scale;
    ctx.fillStyle = '#42ebf5'; ctx.font = `${10 * s / 2}px monospace`;
    ctx.fillText(`SCORE ${String(game.score).padStart(6, '0')}`, 8 * s / 2 * 2, 10 * s);
    ctx.fillStyle = '#fc5554';
    ctx.fillText('♥'.repeat(Math.max(0, game.lives)), 8 * s, 22 * s);
    ctx.fillStyle = '#ffd23f';
    ctx.fillText(`LLAVES ${game.keys}`, 120 * s, 22 * s);
    // nombre de sala (navegación por el castillo)
    if (game.roomName) {
      ctx.fillStyle = '#7a8290'; ctx.font = `${8 * s / 2}px monospace`;
      ctx.fillText(game.roomName, 200 * s, 10 * s);
    }
    if (game.state === 'win') banner('¡GANASTE!', '#39ff14');
    if (game.state === 'gameover') banner('GAME OVER', '#ff4d57');
  }

  function banner(text, color) {
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(0, ch / 2 - 30, cw, 60);
    ctx.fillStyle = color; ctx.font = 'bold 32px monospace'; ctx.textAlign = 'center';
    ctx.fillText(text, cw / 2, ch / 2 + 10); ctx.textAlign = 'left';
  }

  let raf = null;
  let ctx = null;
  let room = null;

  // Estado del jugador (en pixels). El MSX usaba col/row + subpixel; aquí
  // trabajamos en pixels directamente para movimiento suave.
  const player = {
    x: BEHAVIOR.startX, y: BEHAVIOR.startY, w: BEHAVIOR.boxW, h: BEHAVIOR.boxH,
    vx: 0, vy: 0, onGround: false, facing: 1, anim: 0,
  };

  const keys = {};

  // tiles atravesables (configurable también desde el panel del Motor)
  const passThrough = new Set(BEHAVIOR.passThroughTiles);

  function solidAt(px, py) {
    if (px < 0 || px >= SCREEN.W) return true;      // bordes laterales
    if (py < 0) return false;
    if (py >= SCREEN.H) return true;                // piso de pantalla
    const col = (px / 8) | 0, row = (py / 8) | 0;
    if (row < 0 || row >= SCREEN.ROWS) return false;
    if (row < BEHAVIOR.hudRows) return false;       // HUD no colisiona
    // columnas fuera del mapa lógico (30 de ancho): en modo transición no
    // bloquean (la transición de sala se encarga del borde).
    if (col >= 30) return game.roomTransitions ? false : true;
    // collision map real del juego (tile & 0x80 sobre tilemap lógico 0xE496)
    if (room.collision && room.collision[row]) {
      return room.collision[row][col] === 1;
    }
    const idx = room.nametable[row][col];
    return !passThrough.has(idx);
  }

  function boxHitsSolid(x, y) {
    const pts = [
      [x, y], [x + player.w, y], [x, y + player.h], [x + player.w, y + player.h],
      [x + player.w / 2, y], [x + player.w / 2, y + player.h],
    ];
    return pts.some(([px, py]) => {
      // en modo transiciones, no bloquear más allá de los bordes laterales
      // (la transición de sala se encarga); solo bloquea dentro del área visible.
      if (game.roomTransitions && (px < 0 || px >= SCREEN.W)) return false;
      return solidAt(px, py);
    });
  }

  function step() {
    if (BEHAVIOR.movementMode === 'grid') return stepGrid();
    return stepPlatform();
  }

  // Movimiento moderno de plataformas (gravedad + salto)
  function stepPlatform() {
    player.vx = 0;
    if (keys['ArrowLeft'] || keys['a']) { player.vx = -BEHAVIOR.moveSpeed; player.facing = -1; }
    if (keys['ArrowRight'] || keys['d']) { player.vx = BEHAVIOR.moveSpeed; player.facing = 1; }
    if ((keys['ArrowUp'] || keys['w'] || keys[' '] || keys['z']) && player.onGround) {
      player.vy = BEHAVIOR.jumpForce; player.onGround = false;
    }
    player.vy = Math.min(player.vy + BEHAVIOR.gravity, BEHAVIOR.maxFall);
    let nx = player.x + player.vx;
    if (!boxHitsSolid(nx, player.y)) player.x = nx;
    let ny = player.y + player.vy;
    if (!boxHitsSolid(player.x, ny)) { player.y = ny; player.onGround = false; }
    else { if (player.vy > 0) player.onGround = true; player.vy = 0; }
    if (player.vx !== 0 && player.onGround) player.anim = (player.anim + BEHAVIOR.animSpeed) % 4;
    if (player.x < 0) player.x = 0;
    if (player.x > SCREEN.W - player.w) player.x = SCREEN.W - player.w;
  }

  // Movimiento fiel al original (sub_40BB): caminar/trepar por celdas, sin
  // gravedad. Se puede ir en 4 direcciones si la celda destino no es sólida;
  // hacia abajo/arriba solo si hay "escalera" (no sólido) — replica el trepar.
  function stepGrid() {
    let dx = 0, dy = 0;
    if (keys['ArrowLeft'] || keys['a']) { dx = -BEHAVIOR.moveSpeed; player.facing = -1; }
    if (keys['ArrowRight'] || keys['d']) { dx = BEHAVIOR.moveSpeed; player.facing = 1; }
    if (keys['ArrowUp'] || keys['w']) dy = -BEHAVIOR.climbSpeed;
    if (keys['ArrowDown'] || keys['s']) dy = BEHAVIOR.climbSpeed;

    const pcRow = ((player.y + player.h / 2) / 8) | 0;
    const pcCol = ((player.x + player.w / 2) / 8) | 0;

    // --- TRANSICIONES: si avanza hacia un borde abierto, cambiar de sala ---
    if (game.roomTransitions) {
      if (dx > 0 && player.x + player.w >= SCREEN.W - 2 && !solidCell(29, pcRow)) {
        if (changeRoom(1, 0)) { player.x = 2; return; }
      }
      if (dx < 0 && player.x <= 2 && !solidCell(0, pcRow)) {
        if (changeRoom(-1, 0)) { player.x = SCREEN.W - player.w - 2; return; }
      }
      if (dy > 0 && player.y + player.h >= SCREEN.H - 2 && !solidCell(pcCol, 23)) {
        if (changeRoom(0, 1)) { player.y = BEHAVIOR.hudRows * 8 + 2; return; }
      }
      if (dy < 0 && player.y <= BEHAVIOR.hudRows * 8 + 2 && !solidCell(pcCol, BEHAVIOR.hudRows)) {
        if (changeRoom(0, -1)) { player.y = SCREEN.H - player.h - 2; return; }
      }
    }

    let nx = player.x + dx;
    if (dx !== 0 && !boxHitsSolid(nx, player.y)) player.x = nx;
    let ny = player.y + dy;
    if (dy !== 0 && !boxHitsSolid(player.x, ny)) player.y = ny;

    if (dx !== 0 || dy !== 0) player.anim = (player.anim + BEHAVIOR.animSpeed) % 4;
    player.onGround = true;

    if (player.x < 0) player.x = 0;
    if (player.x > SCREEN.W - player.w) player.x = SCREEN.W - player.w;
    if (player.y < BEHAVIOR.hudRows * 8) player.y = BEHAVIOR.hudRows * 8;
    if (player.y > SCREEN.H - player.h) player.y = SCREEN.H - player.h;
  }

  // Cambia a la sala vecina. DESCUBRIMIENTO (sub_5084): el castillo 10x10 está
  // codificado en room_x BCD: nibble alto = fila (decena), nibble bajo = columna
  // (unidad). Arriba/abajo = ±0x10 (DAA); izq/der = ±0x01 (DAA). room_y no se usa
  // para la grilla.
  function changeRoom(dcol, drow) {
    if (!room || !room.meta) return false;
    const rx = room.meta.room_x;
    let col = rx & 0x0F;          // unidad = columna (0-9)
    let rowd = (rx >> 4) & 0x0F;  // decena = fila (0-9)
    col += dcol; rowd += drow;
    if (col < 0 || col > 9 || rowd < 0 || rowd > 9) return false;
    const targetRx = (rowd << 4) | col;   // recomponer BCD
    const next = findRoomByCoords(targetRx);
    if (!next) return false;
    loadRoomIntoEngine(next);
    return true;
  }

  function findRoomByCoords(rx) {
    if (!ASSETS || !ASSETS.rooms) return null;
    return ASSETS.rooms.find(r => r.meta && r.meta.room_x === rx) || null;
  }

  // carga una sala nueva en el motor preservando el estado del juego (llaves, vidas, score)
  function loadRoomIntoEngine(newRoom) {
    room = newRoom;
    if (STATE) STATE.roomIdx = ASSETS.rooms.indexOf(newRoom);
    loadEntities(room);
    game.roomName = room.name;
  }

  // Dibuja el sprite real del jugador (3 capas de color superpuestas,
  // extraídas de la ROM). Anima entre frames al caminar y hace flip
  // horizontal según la dirección.
  function drawPlayer() {
    const s = STATE.scale;
    const pl = ASSETS.player;
    if (!pl || !pl.frames) return drawPlayerFallback();

    // elegir frame: parado = frame 0; caminando = ciclar 0..3
    const walking = player.vx !== 0 && player.onGround;
    const frameIdx = walking ? (Math.floor(player.anim) % pl.frames.length) : 0;
    const frame = pl.frames[frameIdx];
    const flip = player.facing < 0;

    // el sprite es 16x16; lo dibujamos centrado sobre la caja de colisión
    const ox = (player.x - 2) * s;     // -2 para centrar 16px sobre 12px de caja
    const oy = (player.y - 2) * s;

    for (const layer of frame) {
      const col = ASSETS.palette[layer.color & 0xF];
      ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      for (let r = 0; r < 16; r++) {
        const mask = layer.rows[r];
        for (let c = 0; c < 16; c++) {
          if ((mask >> (15 - c)) & 1) {
            const px = flip ? (15 - c) : c;
            ctx.fillRect(ox + px * s, oy + r * s, s, s);
          }
        }
      }
    }
  }

  // fallback por si no hay datos de sprite (no debería ocurrir)
  function drawPlayerFallback() {
    const s = STATE.scale;
    ctx.fillStyle = '#42ebf5';
    ctx.fillRect(player.x * s, player.y * s, player.w * s, player.h * s);
  }

  function frame() {
    if (game.state === 'play') {
      step();
      updateEntities();
    } else if (game.state === 'dead') {
      game.deathTimer--;
      if (game.deathTimer <= 0) respawn();
    }
    // render sala (escalada)
    const off = document.createElement('canvas');
    off.width = SCREEN.W; off.height = SCREEN.H;
    const octx = off.getContext('2d');
    renderRoom(octx, room);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(off, 0, 0, SCREEN.W * STATE.scale, SCREEN.H * STATE.scale);
    drawEntities();
    if (game.state !== 'dead' || (game.deathTimer >> 2) & 1) drawPlayer(); // parpadeo al morir
    drawHUD();
    document.getElementById('fCur').textContent =
      `x${player.x | 0} y${player.y | 0} ${player.onGround ? 'GND' : 'AIR'} · ${game.state}`;
    raf = requestAnimationFrame(frame);
  }

  return {
    start(context, theRoom) {
      ctx = context; room = theRoom;
      ctx.canvas.width = SCREEN.W * STATE.scale;
      ctx.canvas.height = SCREEN.H * STATE.scale;
      player.x = BEHAVIOR.startX; player.y = BEHAVIOR.startY;
      player.vx = player.vy = 0;
      game = {
        lives: 4, score: 0, keys: 0, keysNeeded: 1, state: 'play', deathTimer: 0,
        roomTransitions: (BEHAVIOR.movementMode === 'grid'),
        roomName: theRoom.name, totalKeys: 0, _collected: {},
      };
      loadEntities(room);
      if (!raf) frame();
    },
    reset() {
      player.x = BEHAVIOR.startX; player.y = BEHAVIOR.startY;
      player.vx = player.vy = 0;
      game = { lives: 4, score: 0, keys: 0, keysNeeded: 1, state: 'play', deathTimer: 0 };
      loadEntities(room);
    },
    stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } },
    setPassThrough(set) { passThrough.clear(); set.forEach(v => passThrough.add(v)); },
    keydown(k) { keys[k] = true; },
    keyup(k) { keys[k] = false; },
    behavior: BEHAVIOR,
    game: () => game,
    entities: () => entities,
    behaviorOf,
    typeDefaults: TYPE_DEFAULTS,
    setTypeBehavior,
    player,
  };
})();
