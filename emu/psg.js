/* ============================================================================
 * CASTLE FORGE — PSG AY-3-8910 con síntesis de audio (Web Audio)
 *
 * 16 registros: R0/R1 tono A, R2/R3 tono B, R4/R5 tono C (12 bits c/u),
 * R6 ruido, R7 mixer (bits0-2 tono enable activo-bajo, 3-5 ruido),
 * R8/R9/R10 volumen A/B/C (bit4=envolvente), R11/R12 env período, R13 env forma.
 * Reloj PSG MSX: 1.7897725 MHz. Freq tono = clock / (16 * TP).
 * ========================================================================== */
'use strict';

const PSG_CLOCK = 1789772.5;

class PSG {
  constructor() {
    this.regs = new Uint8Array(16);
    this.sel = 0;
    this.audio = null;
    this.channels = null;
    this.noiseNode = null;
    this.enabled = false;
  }

  reset() { this.regs.fill(0); this.sel = 0; this._applyAll(); }
  selectReg(r) { this.sel = r & 0x0F; }
  writeData(v) { this.regs[this.sel] = v & 0xFF; this._apply(this.sel); }
  read() { return this.regs[this.sel]; }

  initAudio() {
    if (this.audio || typeof window === 'undefined') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    this.audio = ac;
    this.master = ac.createGain();
    this.master.gain.value = 0.15;
    this.master.connect(ac.destination);
    this.channels = [];
    for (let i = 0; i < 3; i++) {
      const osc = ac.createOscillator();
      osc.type = 'square';
      osc.frequency.value = 440;
      const gain = ac.createGain();
      gain.gain.value = 0;
      osc.connect(gain); gain.connect(this.master);
      osc.start();
      this.channels.push({ osc, gain });
    }
    const bufSize = ac.sampleRate;
    const buf = ac.createBuffer(1, bufSize, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) d[i] = Math.random() * 2 - 1;
    const noise = ac.createBufferSource();
    noise.buffer = buf; noise.loop = true;
    const ng = ac.createGain(); ng.gain.value = 0;
    noise.connect(ng); ng.connect(this.master);
    noise.start();
    this.noiseNode = { src: noise, gain: ng };
    this.enabled = true;
    this._applyAll();
  }

  resume() { if (this.audio && this.audio.state === 'suspended') this.audio.resume(); }

  _applyAll() { for (let i = 0; i < 14; i++) this._apply(i); }

  _apply(reg) {
    if (!this.enabled || !this.audio) return;
    const r = this.regs, t = this.audio.currentTime;
    for (let ch = 0; ch < 3; ch++) {
      const tp = (r[ch * 2] | ((r[ch * 2 + 1] & 0x0F) << 8));
      const freq = tp > 0 ? PSG_CLOCK / (16 * tp) : 0;
      const c = this.channels[ch];
      if (freq > 20 && freq < 20000) c.osc.frequency.setValueAtTime(freq, t);
      const volReg = r[8 + ch];
      const level = volReg & 0x0F;
      const toneOn = !(r[7] & (1 << ch));
      const useEnv = !!(volReg & 0x10);
      // si usa envolvente, aproximamos a volumen medio-alto
      const lvl = useEnv ? 12 : level;
      const amp = toneOn ? (lvl / 15) : 0;
      // ataque inmediato + pequeña rampa para evitar clicks
      const target = amp * amp * 0.8;
      const g = c.gain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(target, t + 0.008);
    }
    if (this.noiseNode) {
      let nv = 0;
      for (let ch = 0; ch < 3; ch++) {
        if (!((r[7] >> (3 + ch)) & 1)) {
          const vr = r[8 + ch];
          const lv = (vr & 0x10) ? 12 : (vr & 0x0F);
          nv = Math.max(nv, lv / 15);
        }
      }
      const ng = this.noiseNode.gain.gain;
      ng.cancelScheduledValues(t);
      ng.setValueAtTime(ng.value, t);
      ng.linearRampToValueAtTime(nv * nv * 0.25, t + 0.008);
    }
  }

  mute() {
    if (!this.enabled) return;
    const t = this.audio.currentTime;
    this.channels.forEach(c => c.gain.gain.setTargetAtTime(0, t, 0.01));
    if (this.noiseNode) this.noiseNode.gain.gain.setTargetAtTime(0, t, 0.01);
  }
}
