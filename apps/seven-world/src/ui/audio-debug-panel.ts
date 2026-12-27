import type { AudioDebugSnapshot } from '@ure/audio';

/**
 * Developer-only floating Audio Debugger panel (strictly hidden from formal game UI).
 * Enabled via `?audioDebug=1`, `?debug=1`, `F8`, or the dev button inside the collapsed drawer.
 */
export class AudioDebugPanel {
  private readonly rootEl: HTMLDivElement;
  private readonly summaryEl: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly tableEl: HTMLDivElement;
  private visible = false;
  private lastDrawAt = 0;

  public constructor(parent: HTMLElement) {
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'sw-audio-debug';
    this.rootEl.style.cssText =
      'position:fixed;top:52px;right:12px;width:300px;max-height:72vh;overflow:auto;z-index:920;' +
      'background:rgba(9,13,20,0.88);border:1px solid rgba(110,190,180,0.38);border-radius:6px;' +
      'padding:10px;color:#dbe7ee;font:11px/1.38 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'backdrop-filter:blur(6px);box-shadow:0 8px 24px rgba(0,0,0,0.45);display:none;pointer-events:auto;';

    const header = document.createElement('div');
    header.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-weight:700;color:#62e6c8;';
    header.textContent = 'AUDIO DEBUGGER (F8)';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.style.cssText =
      'background:none;border:none;color:#9cb8b6;font-size:15px;cursor:pointer;padding:0 4px;';
    closeBtn.addEventListener('click', () => this.setVisible(false));
    header.append(closeBtn);

    this.summaryEl = document.createElement('div');
    this.summaryEl.style.cssText = 'white-space:pre-line;margin-bottom:6px;color:#cddae2;';

    this.canvas = document.createElement('canvas');
    this.canvas.width = 276;
    this.canvas.height = 148;
    this.canvas.style.cssText =
      'width:100%;height:148px;border:1px solid rgba(120,160,180,0.28);border-radius:4px;background:#0a111a;margin-bottom:6px;display:block;';
    this.ctx = this.canvas.getContext('2d');

    this.tableEl = document.createElement('div');
    this.tableEl.style.cssText =
      'font-size:10px;line-height:1.35;color:#aec3d0;max-height:180px;overflow:auto;';

    this.rootEl.append(header, this.summaryEl, this.canvas, this.tableEl);
    parent.append(this.rootEl);
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setVisible(show: boolean): void {
    this.visible = show;
    this.rootEl.style.display = show ? 'block' : 'none';
  }

  public toggle(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }

  public update(snap: AudioDebugSnapshot, nowMs: number): void {
    if (!this.visible) return;
    if (nowMs - this.lastDrawAt < 100) return;
    this.lastDrawAt = nowMs;

    const m = snap.music;
    const bus = snap.mixer.effectiveBusGains;
    this.summaryEl.textContent =
      `Voices: ${snap.activeVoiceCount}/${snap.maxVoices} (peak ${snap.peakActiveVoices})  Mode: ${snap.spatialMode}\n` +
      `Cull: ${snap.culledCount}  Coal: ${snap.coalescedCount}  Stolen: ${snap.stolenCount}\n` +
      `Listener: (${snap.listener.position.x.toFixed(1)}, ${snap.listener.position.y.toFixed(1)}, ${snap.listener.position.z.toFixed(1)})\n` +
      `Reverb: ${snap.reverb.preset} wet=${snap.reverb.wetLevel.toFixed(2)} (${snap.reverb.activeZoneId ?? 'canyon'})\n` +
      `Music: ${m.currentState}${m.pendingState ? `→${m.pendingState}` : ''}  Bar ${m.bar}:${m.beat}\n` +
      `Duck: ${(snap.mixer.combatEnergy * 100).toFixed(0)}%  Mus:${bus.music.toFixed(2)} Cmb:${bus.combat.toFixed(2)} Amb:${bus.ambient.toFixed(2)}\n` +
      `Clips: ${snap.resources.ready}/${snap.resources.total} ready (${(snap.resources.estimatedBytes / 1024).toFixed(0)} KB)`;

    this.drawRadar(snap);

    const rows = snap.voices
      .slice()
      .sort((a, b) => a.priority - b.priority || b.effectiveGain - a.effectiveGain)
      .slice(0, 14)
      .map(
        (v) =>
          `P${v.priority} [${v.bus}] ${v.eventId ?? v.clipId} g=${v.effectiveGain.toFixed(2)} p=${v.effectivePan.toFixed(2)} lp=${Math.round(v.effectiveLowpassHz)}`,
      );
    this.tableEl.textContent = '';
    for (const line of rows) {
      const div = document.createElement('div');
      div.textContent = line;
      this.tableEl.append(div);
    }
  }

  private drawRadar(snap: AudioDebugSnapshot): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const scale = 2.0; // pixels per meter (~68m horizontal radius)

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(90,140,160,0.22)';
    ctx.lineWidth = 1;
    for (const r of [16, 32, 48]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * scale * 0.65, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Screen axes cross
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    ctx.moveTo(0, cy);
    ctx.lineTo(w, cy);
    ctx.stroke();

    // Listener center triangle (up-screen = forward)
    ctx.fillStyle = '#62e6c8';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx - 5, cy + 4);
    ctx.lineTo(cx + 5, cy + 4);
    ctx.closePath();
    ctx.fill();

    const lx = snap.listener.position.x;
    const lz = snap.listener.position.z;
    const rx = snap.listener.right.x;
    const rz = snap.listener.right.z;
    const fx = snap.listener.forward.x;
    const fz = snap.listener.forward.z;

    for (const v of snap.voices) {
      if (!v.spatial || v.effectiveGain < 0.005) continue;
      const dx = v.x - lx;
      const dz = v.z - lz;
      const sx = dx * rx + dz * rz;
      const sy = -(dx * fx + dz * fz);
      const px = cx + sx * scale * 0.65;
      const py = cy + sy * scale * 0.65;
      if (px < 2 || px > w - 2 || py < 2 || py > h - 2) continue;

      const color =
        v.bus === 'combat'
          ? '#ff7a59'
          : v.bus === 'ambient'
            ? '#52b8ff'
            : v.bus === 'sfx'
              ? '#e6d375'
              : '#d2a8ff';
      ctx.fillStyle = color;
      const dotR = Math.max(2, Math.min(5, 2 + v.effectiveGain * 4));
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
