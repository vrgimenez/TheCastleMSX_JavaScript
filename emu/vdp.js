/* ============================================================================
 * CASTLE FORGE — VDP TMS9918A emulado (Screen 2 / Graphics II)
 * El Z80 le habla por los puertos 0x98 (data) y 0x99 (addr/registro).
 * Mantiene 16KB de VRAM y renderiza a un framebuffer RGBA de 256x192.
 * ========================================================================== */
'use strict';

const TMS_PALETTE = [
  [0, 0, 0, 0], [0, 0, 0, 255], [33, 200, 66, 255], [94, 220, 120, 255],
  [84, 85, 237, 255], [125, 118, 252, 255], [212, 82, 77, 255], [66, 235, 245, 255],
  [252, 85, 84, 255], [255, 121, 120, 255], [212, 193, 84, 255], [230, 206, 128, 255],
  [33, 176, 59, 255], [201, 91, 186, 255], [204, 204, 204, 255], [255, 255, 255, 255],
];

class VDP {
  constructor() {
    this.vram = new Uint8Array(0x4000);  // 16KB
    this.regs = new Uint8Array(8);
    this.status = 0;
    this.addr = 0;
    this.latch = null;       // primer byte del par de dirección
    this.readAhead = 0;
    this.displayOn = false;
    this.frame = new Uint8Array(256 * 192 * 4);
  }

  // --- interfaz de puertos ---
  writeData(v) {
    this.vram[this.addr & 0x3FFF] = v;
    this.addr = (this.addr + 1) & 0x3FFF;
    this.latch = null;
  }
  readData() {
    const v = this.readAhead;
    this.readAhead = this.vram[this.addr & 0x3FFF];
    this.addr = (this.addr + 1) & 0x3FFF;
    this.latch = null;
    return v;
  }
  writeAddr(v) {
    if (this.latch === null) {
      this.latch = v;
    } else {
      const code = (this.latch) | (v << 8);
      if (v & 0x80) {
        // escritura a registro: v bits 0-2 = num registro
        const reg = v & 0x07;
        this.regs[reg] = this.latch;
        if (reg === 1) this.displayOn = !!(this.latch & 0x40);
      } else if (v & 0x40) {
        this.addr = code & 0x3FFF;  // set write addr
      } else {
        this.addr = code & 0x3FFF;  // set read addr
        this.readAhead = this.vram[this.addr];
        this.addr = (this.addr + 1) & 0x3FFF;
      }
      this.latch = null;
    }
  }
  readStatus() {
    const s = this.status;
    this.status &= 0x7F;   // limpiar bit de interrupt al leer
    this.latch = null;
    return s;
  }

  // --- acceso usado por el BIOS stub ---
  writeVram(a, v) { this.vram[a & 0x3FFF] = v; }
  readVram(a) { return this.vram[a & 0x3FFF]; }
  setWriteAddr(a) { this.addr = a & 0x3FFF; }
  setReadAddr(a) { this.addr = a & 0x3FFF; this.readAhead = this.vram[this.addr]; }
  fillVram(a, val, count) { for (let i = 0; i < count; i++) this.vram[(a + i) & 0x3FFF] = val; }
  setMode(m) { /* asumimos Screen 2 */ }
  // Configura los registros del VDP para Screen 2 (Graphics II), igual que
  // hace la BIOS del MSX en CHGMOD(2). Direcciones estándar de tablas:
  //   pattern 0x0000, name 0x1800, color 0x2000, sprite attr 0x1B00, sprite pat 0x3800
  initScreen2() {
    this.regs[0] = 0x02;  // M3=1 (Graphics II)
    this.regs[1] = 0xE2;  // BL=1(display on), IE=1(int), M1=0,M2=0, sprites 16x16
    this.regs[2] = 0x06;  // name table  = 0x06 << 10 = 0x1800
    this.regs[3] = 0xFF;  // color table = 0xFF -> 0x2000 (bit7) con full mask
    this.regs[4] = 0x03;  // pattern gen = 0x03 << 11 = 0x1800? -> ver mask abajo
    this.regs[5] = 0x36;  // sprite attr = 0x36 << 7 = 0x1B00
    this.regs[6] = 0x07;  // sprite pat  = 0x07 << 11 = 0x3800
    this.regs[7] = 0x01;  // colores texto (no usado en S2)
    this.displayOn = true;
  }
  enableDisplay(on) { this.displayOn = on; }
  clearSprites() {
    // Y de todos los sprites a 0xD0 (terminador). Tabla en base de attr.
    const base = (this.regs[5] & 0x7F) << 7;
    for (let i = 0; i < 32; i++) this.vram[(base + i * 4) & 0x3FFF] = 0xD0;
  }
  vblank() { this.status |= 0x80; }
  interruptsEnabled() { return !!(this.regs[1] & 0x20); }

  // --- direcciones de tablas según registros del VDP ---
  nameTableBase()    { return (this.regs[2] & 0x0F) << 10; }
  patternBase()      { return (this.regs[4] & 0x07) << 11; }
  colorBase()        { return (this.regs[3] & 0x80) << 6; }  // bit7 -> 0x2000
  spriteAttrBase()   { return (this.regs[5] & 0x7F) << 7; }
  spritePatternBase(){ return (this.regs[6] & 0x07) << 11; }

  // --- render de un frame completo a this.frame (RGBA 256x192) ---
  render() {
    const fb = this.frame;
    // fondo: color de borde (reg7 low nibble) o negro
    const bg = TMS_PALETTE[this.regs[7] & 0x0F] || [0, 0, 0, 255];
    for (let i = 0; i < fb.length; i += 4) {
      fb[i] = 0; fb[i + 1] = 0; fb[i + 2] = 0; fb[i + 3] = 255;
    }
    if (!(this.regs[1] & 0x40)) return fb;   // bit6 de reg1 = display enable

    const nameBase = 0x1800;     // Screen 2 estándar (coincide con dumps)
    const patBase = 0x0000;
    const colBase = 0x2000;

    for (let row = 0; row < 24; row++) {
      const third = (row >> 3) & 3;
      for (let col = 0; col < 32; col++) {
        const nameIdx = this.vram[(nameBase + row * 32 + col) & 0x3FFF];
        // cada tercio usa su propio banco de 0x800 (256 tiles) en pattern y color
        const bank = third * 0x800;
        for (let r = 0; r < 8; r++) {
          const pat = this.vram[(patBase + bank + nameIdx * 8 + r) & 0x3FFF];
          const colByte = this.vram[(colBase + bank + nameIdx * 8 + r) & 0x3FFF];
          const ink = TMS_PALETTE[(colByte >> 4) & 0x0F];
          const paper = TMS_PALETTE[colByte & 0x0F];
          for (let b = 0; b < 8; b++) {
            const on = (pat >> (7 - b)) & 1;
            let c = on ? ink : paper;
            if (c[3] === 0) c = bg;
            const x = col * 8 + b, y = row * 8 + r;
            const o = (y * 256 + x) * 4;
            fb[o] = c[0]; fb[o + 1] = c[1]; fb[o + 2] = c[2]; fb[o + 3] = 255;
          }
        }
      }
    }
    this._renderSprites(fb);
    return fb;
  }

  _renderSprites(fb) {
    const attrBase = this.spriteAttrBase();
    const patBase = this.spritePatternBase();
    const size16 = !!(this.regs[1] & 0x02);   // sprites 16x16
    const mag = !!(this.regs[1] & 0x01);
    const sz = (size16 ? 16 : 8) * (mag ? 2 : 1);
    // dibujamos de menor a mayor prioridad (slot 31 primero, 0 último)
    for (let i = 31; i >= 0; i--) {
      const a = attrBase + i * 4;
      let y = this.vram[a & 0x3FFF];
      if (y === 0xD0) continue;        // terminador
      y = (y + 1) & 0xFF;              // el MSX dibuja en y+1
      const x = this.vram[(a + 1) & 0x3FFF];
      const patNum = this.vram[(a + 2) & 0x3FFF];
      const colByte = this.vram[(a + 3) & 0x3FFF];
      const color = TMS_PALETTE[colByte & 0x0F];
      const ec = (colByte & 0x80) ? -32 : 0;  // early clock
      if (color[3] === 0) continue;
      const pbase = patBase + (size16 ? (patNum & 0xFC) : patNum) * 8;
      for (let qy = 0; qy < (size16 ? 16 : 8); qy++) {
        for (let qx = 0; qx < (size16 ? 16 : 8); qx++) {
          // column-major: cuadrante = (qx>=8)*2 + (qy>=8)
          const quad = ((qx >= 8) ? 2 : 0) + ((qy >= 8) ? 1 : 0);
          const byte = this.vram[(pbase + quad * 8 + (qy & 7)) & 0x3FFF];
          if ((byte >> (7 - (qx & 7))) & 1) {
            const px = x + qx + ec, py = y + qy;
            if (px >= 0 && px < 256 && py >= 0 && py < 192) {
              const o = (py * 256 + px) * 4;
              fb[o] = color[0]; fb[o + 1] = color[1]; fb[o + 2] = color[2]; fb[o + 3] = 255;
            }
          }
        }
      }
    }
  }
}
