/* ============================================================================
 * CASTLE FORGE — Emulador MSX1 (fiel)
 * msx.js — La máquina: mapa de memoria, BIOS stub, puertos, y el bus que
 * conecta el core Z80 (Molly Howell) con nuestro VDP y PSG.
 *
 * Mapa de memoria MSX (modo cartucho 32KB en slot, RAM en otro slot):
 *   0x0000-0x3FFF : BIOS (stub nuestro: rutinas que el juego usa)
 *   0x4000-0xBFFF : ROM del cartucho (32KB, páginas 1 y 2)
 *   0xC000-0xFFFF : RAM (incluye work area del sistema en 0xF000+)
 *
 * El juego pone su stack en 0xF000 y usa work-area vars en 0xF3xx.
 * ========================================================================== */
'use strict';

class MSX {
  constructor(rom, vdp, psg) {
    this.rom = rom;            // Uint8Array 32KB
    this.vdp = vdp;
    this.psg = psg;
    this.ram = new Uint8Array(0x10000);  // memoria plana de trabajo (0x0000-0xFFFF)
    this.biosTraps = this._buildBiosTraps();
    this.input = { stick: 0, trig: false };  // joystick decodificado
    this.halted = false;

    // Cargar ROM en 0x4000
    for (let i = 0; i < rom.length && i < 0x8000; i++) {
      this.ram[0x4000 + i] = rom[i];
    }
    // Sembrar work-area mínima del MSX que el juego espera
    this._seedWorkArea();

    // Core Z80 con nuestro bus
    const self = this;
    this.cpu = new Z80({
      mem_read: (a) => self.memRead(a & 0xFFFF),
      mem_write: (a, v) => self.memWrite(a & 0xFFFF, v & 0xFF),
      io_read: (p) => self.ioRead(p & 0xFF),
      io_write: (p, v) => self.ioWrite(p & 0xFF, v & 0xFF),
    });
    this.cpu.reset();
    this.cpu.setPC && this.cpu.setPC(0x4010);  // por si expone setter
  }

  _seedWorkArea() {
    // Variables de sistema MSX relevantes (valores típicos)
    // EXPTBL (0xFCC1): slot de BIOS. CLIKSW, etc. Las dejamos en 0.
    // El juego setea las suyas (0xF3xx) durante INIT.
    this.ram[0xFCC1] = 0x00;   // EXPTBL[0]
    // RG0SAV..RG7SAV (0xF3DF-0xF3E6): shadow de registros VDP
  }

  // --------------------------------------------------------------------------
  // BUS DE MEMORIA
  // --------------------------------------------------------------------------
  memRead(a) {
    // Trap de BIOS: si el PC entra a una rutina de BIOS conocida, la
    // interceptamos en ioRead/run. Aquí solo devolvemos memoria.
    return this.ram[a];
  }

  memWrite(a, v) {
    // La ROM (0x4000-0xBFFF) y BIOS (0x0000-0x3FFF) son de solo lectura
    if (a < 0xC000) {
      // permitir escritura solo en RAM alta; ignorar escrituras a ROM/BIOS
      // (el juego no escribe ahí; si lo hace, es un bug que queremos detectar)
      if (a >= 0x4000) return; // ROM cartucho: read-only
      return;                  // BIOS: read-only
    }
    this.ram[a] = v;
  }

  // --------------------------------------------------------------------------
  // PUERTOS I/O — VDP (0x98/0x99), PSG (0xA0/0xA1/0xA2), PPI (0xA8-0xAB)
  // --------------------------------------------------------------------------
  ioRead(p) {
    switch (p) {
      case 0x98: return this.vdp.readData();
      case 0x99: return this.vdp.readStatus();
      case 0xA2: return this.psg.read();
      case 0xA9: return this._readKeyboardRow();  // PPI port B (teclado)
      default: return 0xFF;
    }
  }

  ioWrite(p, v) {
    switch (p) {
      case 0x98: this.vdp.writeData(v); break;
      case 0x99: this.vdp.writeAddr(v); break;
      case 0xA0: this.psg.selectReg(v); break;
      case 0xA1: this.psg.writeData(v); break;
      case 0xAA: this._ppiC = v; break;  // PPI port C (selección fila teclado)
      default: break;
    }
  }

  _readKeyboardRow() {
    // El MSX lee el teclado por filas vía PPI. Para los cursores y espacio
    // mapeamos las filas relevantes. Fila seleccionada en _ppiC bits 0-3.
    const row = (this._ppiC || 0) & 0x0F;
    return this._keyMatrix ? (this._keyMatrix[row] ?? 0xFF) : 0xFF;
  }

  // --------------------------------------------------------------------------
  // BIOS STUB — rutinas que el juego llama con CALL 0x00XX
  // Se ejecutan interceptando el PC antes de ejecutar la instrucción.
  // --------------------------------------------------------------------------
  _buildBiosTraps() {
    // Direcciones oficiales del MSX Technical Data Book
    return {
      0x0047: 'WRTVRM', 0x004A: 'RDVRM', 0x004D: 'WRTVRM', 0x0050: 'CHGCLR',
      0x005C: 'LDIRVM', 0x0056: 'INITIO', 0x0059: 'INIFNK', 0x0041: 'INITXT',
      0x0044: 'INIGRP', 0x0071: 'CLRSPR', 0x0069: 'DISSCR', 0x006C: 'ENASCR',
      0x004E: 'FILVRM', 0x0090: 'GICINI', 0x0093: 'WRTPSG', 0x0096: 'RDPSG',
      0x00D5: 'GTSTCK', 0x00D8: 'GTTRIG', 0x003B: 'KEYINT', 0x0024: 'DCOMPR',
      0x0141: 'RDSLT', 0x0138: 'RSLREG', 0x008D: 'CHGET', 0x00C0: 'BEEP',
      0x00C3: 'CLS', 0x00A2: 'CHPUT', 0x00C6: 'POSIT', 0x015F: 'CKCNTC',
      0x0156: 'ISCNTC', 0x0062: 'CHGMOD', 0x0042: 'INITXT2',
    };
  }

  // Ejecuta una rutina de BIOS en JS leyendo/escribiendo registros del Z80,
  // y simula el RET (saca la dirección de retorno del stack -> PC).
  _execBios(name, st) {
    const v = this.vdp, set = {};
    const pop16 = () => {
      const lo = this.ram[st.sp], hi = this.ram[(st.sp + 1) & 0xFFFF];
      st.sp = (st.sp + 2) & 0xFFFF;
      return lo | (hi << 8);
    };
    switch (name) {
      case 'WRTVRM':  // (HL) <- A
        v.writeVram((st.h << 8) | st.l, st.a); break;
      case 'RDVRM':   // A <- (HL)
        set.a = v.readVram((st.h << 8) | st.l); break;
      case 'SETWRT':  // set VRAM write addr = HL
        v.setWriteAddr((st.h << 8) | st.l); break;
      case 'SETRD':   // set VRAM read addr = HL
        v.setReadAddr((st.h << 8) | st.l); break;
      case 'FILVRM':  // fill: VRAM[HL..] = A, BC veces
        v.fillVram((st.h << 8) | st.l, st.a, (st.b << 8) | st.c); break;
      case 'LDIRVM': { // VRAM[DE..] <- RAM[HL..], BC bytes
        let hl = (st.h << 8) | st.l, de = (st.d << 8) | st.e, bc = (st.b << 8) | st.c;
        for (let i = 0; i < bc; i++) v.writeVram((de + i) & 0xFFFF, this.ram[(hl + i) & 0xFFFF]);
        set.h = ((hl + bc) >> 8) & 0xFF; set.l = (hl + bc) & 0xFF;
        set.d = ((de + bc) >> 8) & 0xFF; set.e = (de + bc) & 0xFF;
        set.b = 0; set.c = 0;
        break;
      }
      case 'CHGMOD': case 'INIGRP':
        v.initScreen2(); this._displayLatched = true; break;
      case 'INITXT': case 'INITXT2':
        v.initScreen2(); this._displayLatched = true; break;
      case 'RDSLT': {
        // Lee un byte del slot indicado. A=slot, HL=dirección.
        // En nuestro modelo de memoria plana, el dato está en ram[HL].
        const addr = (st.h << 8) | st.l;
        set.a = this.ram[addr & 0xFFFF];
        break;
      }
      case 'RSLREG':
        set.a = 0x00; break;          // registro de slots primario (todo slot 0)
      case 'NSETRD': break;           // no-op
      case 'CHGCLR': case 'INITIO': case 'INIFNK': case 'CHPUT':
      case 'POSIT': case 'CKCNTC': case 'ISCNTC':
        break;                         // no-ops seguros
      case 'DISSCR': v.regs[1] &= ~0x40; v.displayOn = false; break;
      case 'ENASCR': v.regs[1] |= 0x40; v.displayOn = true; break;
      case 'CLRSPR': v.clearSprites(); break;
      case 'GICINI': this.psg.reset(); break;
      case 'WRTPSG': this.psg.selectReg(st.a); this.psg.writeData(st.e); break;
      case 'RDPSG':  this.psg.selectReg(st.a); set.a = this.psg.read(); break;
      case 'GTSTCK': // A <- dirección del joystick (0-8). Cursores = stick 0.
        set.a = this.input.stick; break;
      case 'GTTRIG': // A <- 0xFF si trigger pulsado, 0 si no
        set.a = this.input.trig ? 0xFF : 0x00; break;
      case 'DCOMPR': // compara HL con DE -> flags. El juego lo usa para chequeo.
        { const hl = (st.h << 8) | st.l, de = (st.d << 8) | st.e;
          st.flags.Z = (hl === de) ? 1 : 0; st.flags.C = (hl < de) ? 1 : 0; }
        break;
      case 'KEYINT':
        // La rutina de interrupt de la BIOS restaura los registros del VDP
        // desde las shadow vars cada VBlank, manteniendo el display encendido.
        v.regs[1] |= 0x40;  // mantener display ON
        break;
      case 'BEEP': case 'CLS': case 'CHGET':
        break; // no-ops seguros para este juego
      default: break;
    }
    // aplicar cambios de registros
    Object.assign(st, set);
    // simular RET: PC = pop del stack
    st.pc = pop16();
    this.cpu.setState(st);
  }

  // --------------------------------------------------------------------------
  // EJECUCIÓN — un frame de video (60Hz NTSC ~ 59736 ciclos Z80 @ 3.58MHz)
  // --------------------------------------------------------------------------
  runFrame() {
    const CYCLES_PER_FRAME = 59736;
    let cycles = 0;
    let guard = 0;
    while (cycles < CYCLES_PER_FRAME && guard < 200000) {
      guard++;
      const st = this.cpu.getState();
      // ¿el PC apunta a una rutina de BIOS? -> ejecutarla en JS
      const trap = this.biosTraps[st.pc];
      if (trap) {
        this._execBios(trap, st);
        cycles += 20;  // costo aproximado de la rutina
        continue;
      }
      const c = this.cpu.run_instruction();
      cycles += (c || 4);
    }
    // VBlank: setear bit de status del VDP y disparar interrupt si habilitado
    this.vdp.vblank();
    // La BIOS, en su handler de interrupt, mantiene el display encendido
    // restaurando los registros del VDP desde las shadow vars. Lo replicamos:
    if (this._displayLatched) this.vdp.regs[1] |= 0x40;
    if (this.vdp.interruptsEnabled()) {
      this.cpu.interrupt(false, 0x38);  // modo 1: RST 0x38
    }
  }

  setInput(stick, trig) { this.input.stick = stick; this.input.trig = trig; }
}
