/* ============================================================================
 * CASTLE FORGE — Interfaz del emulador para el navegador
 * Conecta MSX (Z80+VDP+PSG) con el canvas y el teclado, y corre el loop a 60fps.
 * ========================================================================== */
'use strict';

const Emulator = (() => {
  let msx = null, vdp = null, psg = null;
  let raf = null, ctx = null, scale = 2;
  let imgData = null, offCanvas = null, offCtx = null;
  const keys = {};
  let running = false;
  let frameCount = 0;

  // Mapeo de teclas -> dirección GTSTCK (0-8) del MSX
  function computeStick() {
    const up = keys['ArrowUp'] || keys['w'];
    const down = keys['ArrowDown'] || keys['s'];
    const left = keys['ArrowLeft'] || keys['a'];
    const right = keys['ArrowRight'] || keys['d'];
    // 0=nada 1=↑ 2=↗ 3=→ 4=↘ 5=↓ 6=↙ 7=← 8=↖
    if (up && right) return 2;
    if (down && right) return 4;
    if (down && left) return 6;
    if (up && left) return 8;
    if (up) return 1;
    if (right) return 3;
    if (down) return 5;
    if (left) return 7;
    return 0;
  }

  function trigPressed() {
    return !!(keys[' '] || keys['z'] || keys['Z'] || keys['Control'] || keys['x']);
  }

  // Carga la ROM (Uint8Array) y arranca la máquina
  function load(romBytes) {
    vdp = new VDP();
    psg = new PSG();
    msx = new MSX(romBytes, vdp, psg);
    // fijar PC inicial en INIT (0x4010) y stack
    const st = msx.cpu.getState();
    st.pc = 0x4010; st.sp = 0xF000;
    msx.cpu.setState(st);
    frameCount = 0;
  }

  function attach(canvas, scaleFactor) {
    ctx = canvas.getContext('2d');
    scale = scaleFactor || 2;
    canvas.width = 256 * scale;
    canvas.height = 192 * scale;
    ctx.imageSmoothingEnabled = false;
    // canvas intermedio 256x192 para escalar con nearest
    offCanvas = document.createElement('canvas');
    offCanvas.width = 256; offCanvas.height = 192;
    offCtx = offCanvas.getContext('2d');
    imgData = offCtx.createImageData(256, 192);
  }

  function frame() {
    if (!running) return;
    // input -> máquina
    msx.setInput(computeStick(), trigPressed());
    // ejecutar un frame de video
    msx.runFrame();
    frameCount++;
    // render
    const fb = vdp.render();
    imgData.data.set(fb);
    offCtx.putImageData(imgData, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(offCanvas, 0, 0, 256 * scale, 192 * scale);
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    // activar audio (requiere gesto del usuario por política de autoplay)
    if (psg && psg.initAudio) { psg.initAudio(); psg.resume(); }
    frame();
  }
  function stop() {
    running = false;
    if (psg && psg.mute) psg.mute();
    if (raf) { cancelAnimationFrame(raf); raf = null; }
  }

  // Avanza el emulador automáticamente hasta entrar al game loop (pasa la intro
  // con fire sostenido). Devuelve true si llegó al gameplay.
  function reachGameplay(maxFrames) {
    if (!msx) return false;
    const max = maxFrames || 1200;
    for (let f = 0; f < max; f++) {
      msx.setInput(0, f % 4 < 2);   // fire intermitente
      // ejecutar frame detectando si el PC entra al game loop
      let cycles = 0, guard = 0, reached = false;
      while (cycles < 59736 && guard < 200000) {
        guard++;
        const s = msx.cpu.getState();
        if (s.pc >= 0x4064 && s.pc <= 0x40C0) reached = true;
        if (msx.biosTraps[s.pc]) { msx._execBios(msx.biosTraps[s.pc], s); cycles += 20; continue; }
        cycles += (msx.cpu.run_instruction() || 4);
      }
      vdp.vblank();
      if (msx._displayLatched) vdp.regs[1] |= 0x40;
      if (vdp.interruptsEnabled()) msx.cpu.interrupt(false, 0x38);
      if (reached) {
        // estabilizar unos frames sin input
        for (let k = 0; k < 8; k++) { msx.setInput(0, false); msx.runFrame(); }
        return true;
      }
    }
    return false;
  }

  // Llama a una subrutina del juego (addr) y espera su RET, usando una
  // dirección de retorno trampa en el stack. Usado para forzar redibujos.
  function callSub(addr) {
    const s = msx.cpu.getState();
    const MAGIC = 0xFFFE;
    s.sp = (s.sp - 2) & 0xFFFF;
    msx.ram[s.sp] = MAGIC & 0xFF; msx.ram[(s.sp + 1) & 0xFFFF] = MAGIC >> 8;
    s.pc = addr; msx.cpu.setState(s);
    let guard = 0;
    while (guard < 800000) {
      guard++;
      const cs = msx.cpu.getState();
      if (cs.pc === MAGIC) break;
      if (msx.biosTraps[cs.pc]) { msx._execBios(msx.biosTraps[cs.pc], cs); continue; }
      msx.cpu.run_instruction();
    }
  }

  // Captura todas las salas del castillo barriendo las room-coords y forzando
  // el redibujo (sub_64DD). Limpia la name table antes de cada una para evitar
  // residuos. Devuelve un array de rooms en nuestro formato.
  function captureCastle() {
    if (!msx) return [];
    // asegurar gameplay inicializado
    reachGameplay(1200);
    const v = vdp.vram;
    const sig = () => { let h = 0; for (let i = 0x1800; i < 0x1B00; i++) h = (h * 31 + v[i]) >>> 0; return h; };
    const nz = () => { let n = 0; for (let i = 0x1800; i < 0x1B00; i++) if (v[i]) n++; return n; };
    const seen = new Set();
    const rooms = [];
    // room_x es BCD: nibble alto = decena (0-9), nibble bajo = unidad (0-9).
    // room_y recorre 0-9. Esto cubre las 100 habitaciones del castillo.
    for (let xd = 0; xd < 10; xd++) for (let xu = 0; xu < 10; xu++) {
      const rx = (xd << 4) | xu;
      for (let ry = 0; ry < 10; ry++) {
        for (let i = 0x1800; i < 0x1B00; i++) v[i] = 0;  // limpiar name table
        msx.ram[0xE320] = rx; msx.ram[0xE321] = ry;
        callSub(0x64DD);
        const s = sig();
        if (nz() > 80 && !seen.has(s)) {
          seen.add(s);
          rooms.push(captureRoom(`castle_${xd}${xu}_${ry}`));
        }
      }
    }
    return rooms;
  }

  function keydown(k) { keys[k] = true; }
  function keyup(k) { keys[k] = false; }

  // --- PUENTE: capturar la pantalla actual del emulador a nuestro formato ---
  // Vuelca la VRAM viva (name table + tiles + sprites) a un objeto "room"
  // idéntico al de assets.json, para que nuestro motor/editor lo consuma.
  function captureRoom(name) {
    if (!vdp) return null;
    const v = vdp.vram;
    const nt = [];
    for (let r = 0; r < 24; r++) {
      const row = [];
      for (let c = 0; c < 32; c++) row.push(v[0x1800 + r * 32 + c]);
      nt.push(row);
    }
    const tiles = [];
    for (let b = 0; b < 3; b++) {
      const bank = [];
      for (let t = 0; t < 256; t++) {
        bank.push({
          pattern: Array.from(v.slice(b * 0x800 + t * 8, b * 0x800 + t * 8 + 8)),
          color: Array.from(v.slice(0x2000 + b * 0x800 + t * 8, 0x2000 + b * 0x800 + t * 8 + 8)),
        });
      }
      tiles.push(bank);
    }
    const sprites = [];
    for (let i = 0; i < 32; i++) {
      const y = v[0x1B00 + i * 4];
      if (y === 0xD0) break;
      sprites.push({ slot: i, y, x: v[0x1B00 + i * 4 + 1], pattern: v[0x1B00 + i * 4 + 2], color: v[0x1B00 + i * 4 + 3] });
    }
    // CLASIFICACIÓN: leer la tabla de objetos del juego (0xE416, 8 x 5 bytes)
    // que tiene el TIPO real de cada entidad, en vez de adivinar por sprite.
    // Estructura: [flag, type, col, row, data]. Tipos identificados del disasm:
    //   0x36 -> objeto estático recogible (llave/tesoro)  [handler inline]
    //   0x37 -> objeto especial                            [sub_4901]
    //   0x38 -> enemigo con movimiento                     [sub_48AD, colisión]
    //   0x39/0x3A -> enemigo/proyectil                     [sub_4882/487A]
    //   0x3B -> objeto fijo con render (puerta/salida)     [sub_4872]
    const TYPE_MAP = {
      0x36: 'key', 0x37: 'collectible', 0x38: 'enemy',
      0x39: 'enemy', 0x3A: 'enemy', 0x3B: 'door',
    };
    const ents = [];
    if (msx) {
      for (let i = 0; i < 8; i++) {
        const base = 0xE416 + i * 5;
        const flag = msx.ram[base];
        if (!flag) continue;
        const type = msx.ram[base + 1];
        const col = msx.ram[base + 2];
        const row = msx.ram[base + 3];
        const data = msx.ram[base + 4];
        ents.push({
          id: ents.length + 1,
          type: TYPE_MAP[type] || 'object',
          rawType: type,
          x: col * 8, y: row * 8,    // celdas -> pixels
          col, row, data,
        });
      }
    }
    // Si no hay objetos en la tabla (ej. pantalla de título), derivar de sprites
    // visibles como fallback (sin clasificar -> 'sprite').
    if (ents.length === 0) {
      const used = new Set();
      for (const s of sprites) {
        if (s.y === 0 || s.y >= 200 || s.color === 0) continue;
        const k = s.x + ',' + s.y;
        if (used.has(k)) continue;
        used.add(k);
        ents.push({ id: ents.length + 1, type: 'sprite', x: s.x, y: s.y, pattern: s.pattern, color: s.color });
      }
    }
    return {
      name: name || ('captured_' + Date.now()), source: 'emulator-live',
      nametable: nt, sprites, tiles, entities: ents,
      meta: msx ? {
        room_x: msx.ram[0xE320], room_y: msx.ram[0xE321],
        room_num: msx.ram[0xE333], lives: msx.ram[0xE324],
      } : null,
    };
  }

  return {
    load, attach, start, stop, keydown, keyup, captureRoom, reachGameplay, captureCastle,
    isRunning: () => running,
    getVdp: () => vdp,
    getMsx: () => msx,
    getFrameCount: () => frameCount,
    reset() { if (msx) { const st = msx.cpu.getState(); /* recargar */ } },
  };
})();
