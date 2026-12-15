import {
  type AssetManager,
  type GltfAsset,
  VK_FORMAT_R8G8B8A8_SRGB,
  buildKtx2Container,
  inspectGltfAsset,
  ktx2ToTextureImageData,
  optimizeMeshGeometry,
} from '@ure/assets';
import type { AudioVoiceParams, IAudioBackend } from '@ure/audio';
import {
  type FrameProfileSummary,
  type FrameProfiler,
  type IDebugService,
  auditSceneSnapshot,
} from '@ure/debug';
import { Quaternion, type Ray, type Vec3Like, Vector3 } from '@ure/math';
import type { IPhysicsWorld } from '@ure/physics';
import type { DebugLinesBatch, FrameRenderStats } from '@ure/renderer-core';
import type { Scene, VisibleRenderableItem } from '@ure/scene';

const COLOR_COLLIDER_ACTIVE = { r: 0.18, g: 0.98, b: 0.52, a: 0.95 };
const COLOR_COLLIDER_SLEEP = { r: 0.98, g: 0.78, b: 0.24, a: 0.85 };
const COLOR_TRIGGER_ZONE = { r: 0.95, g: 0.28, b: 1.0, a: 0.95 };
const COLOR_CONTACT = { r: 1.0, g: 0.22, b: 0.34, a: 1.0 };
const COLOR_AABB = { r: 0.22, g: 0.85, b: 1.0, a: 0.85 };
const COLOR_RAY = { r: 1.0, g: 0.92, b: 0.22, a: 1.0 };

/**
 * Lightweight zero-asset Web Audio API procedural sound synthesizer backend implementing `IAudioBackend`.
 * Respects browser autoplay policies by lazily unlocking `AudioContext` on user interaction.
 */
export class WebAudioSynthBackend implements IAudioBackend {
  public readonly backendId = 'web-audio-synth';
  private ctx: AudioContext | null = null;
  private masterGainNode: GainNode | null = null;
  private masterVolume = 0.5;

  public initialize(): void {
    // Lazy AudioContext creation on first gesture to satisfy browser autoplay policy.
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGainNode = this.ctx.createGain();
      this.masterGainNode.gain.value = this.masterVolume;
      this.masterGainNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      const ctx = this.ctx;
      // Closing the page rejects a pending autoplay resume.
      void ctx.resume().catch((error: unknown) => {
        if (this.ctx === ctx) console.warn('Unable to resume Playground audio', error);
      });
    }
    return this.ctx;
  }

  public startVoice(_sourceId: string, clipId: string, params: AudioVoiceParams): void {
    if (this.masterVolume <= 0.001 || params.gain <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGainNode) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

    if (clipId === 'burst') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520 * params.pitch, now);
      osc.frequency.exponentialRampToValueAtTime(190 * params.pitch, now + 0.16);
    } else if (clipId === 'impact') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220 * params.pitch, now);
      osc.frequency.exponentialRampToValueAtTime(75 * params.pitch, now + 0.12);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660 * params.pitch, now);
      osc.frequency.exponentialRampToValueAtTime(880 * params.pitch, now + 0.09);
    }

    const peak = Math.min(0.25, params.gain * 0.18);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(env);
    if (panner) {
      panner.pan.value = Math.max(-1, Math.min(1, params.pan));
      env.connect(panner);
      panner.connect(this.masterGainNode);
    } else {
      env.connect(this.masterGainNode);
    }
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public updateVoice(_sourceId: string, _params: AudioVoiceParams): void {
    // One-shot synth voices complete automatically.
  }

  public pauseVoice(_sourceId: string): void {}
  public resumeVoice(_sourceId: string): void {}
  public stopVoice(_sourceId: string): void {}

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(2, volume));
    if (this.masterGainNode) {
      this.masterGainNode.gain.value = this.masterVolume;
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGainNode = null;
    }
  }
}

/**
 * Decoupled Playground M6 Debug Visualization, Profiler Sparkline & Asset/Scene Audit adapter.
 */
export class DebugShowcaseAdapter {
  public showColliders = false;
  public showAABBs = false;
  public showAxes = false;

  private readonly sparkHistory = new Float32Array(120);
  private readonly scratchPos = new Vector3();
  private readonly scratchRot = new Quaternion();
  private readonly scratchHalf = new Vector3();

  private lastRayOrigin: Vector3 | null = null;
  private lastRayDir: Vector3 | null = null;
  private lastRayLength = 12;
  private lastRayExpiresMs = 0;

  public recordPickRay(ray: Ray, length: number = 14): void {
    this.lastRayOrigin = new Vector3().copy(ray.origin);
    this.lastRayDir = new Vector3().copy(ray.direction).normalize();
    this.lastRayLength = Math.max(0.5, length);
    this.lastRayExpiresMs = performance.now() + 3500;
  }

  /** Register a real embedded KTX2 procedural swatch in AssetManager to showcase KTX2 + dep tracking. */
  public bootstrapSampleKtx2Asset(assets: AssetManager): void {
    const pixels = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const off = (y * 8 + x) * 4;
        const checker = (x + y) % 2 === 0;
        pixels[off] = checker ? 64 : 210;
        pixels[off + 1] = checker ? 165 : 235;
        pixels[off + 2] = 255;
        pixels[off + 3] = 255;
      }
    }
    const buf = buildKtx2Container(8, 8, pixels, { vkFormat: VK_FORMAT_R8G8B8A8_SRGB });
    const ktx2 = assets.loadKtx2FromBuffer('procedural://showcase-swatch.ktx2', buf);
    ktx2ToTextureImageData(ktx2, 0);
    if (assets.has('procedural://ure-showcase.glb')) {
      assets.registerDependency(
        'procedural://ure-showcase.glb',
        'procedural://showcase-swatch.ktx2',
      );
    }
  }

  public buildDebugBatch(
    debug: IDebugService,
    physics: IPhysicsWorld,
    visibleItems: readonly VisibleRenderableItem[],
    alpha: number,
  ): DebugLinesBatch | null {
    const draw = debug.draw;
    draw.clear();

    if (this.showAxes) {
      draw.drawAxes({ x: 0, y: 0.05, z: 0 }, 2.0);
    }

    if (this.showColliders) {
      const bodies = physics.getBodies();
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if (!body || body.shape.kind === 'plane' || body.shape.kind === 'heightfield') continue;
        body.getInterpolatedTransform(alpha, this.scratchPos, this.scratchRot);
        const col = body.isTrigger
          ? COLOR_TRIGGER_ZONE
          : body.sleeping
            ? COLOR_COLLIDER_SLEEP
            : COLOR_COLLIDER_ACTIVE;
        if (body.shape.kind === 'box') {
          this.scratchHalf.set(
            body.shape.halfExtents.x + 0.012,
            body.shape.halfExtents.y + 0.012,
            body.shape.halfExtents.z + 0.012,
          );
          draw.drawOrientedBox(this.scratchPos, this.scratchHalf, this.scratchRot, col);
        } else if (body.shape.kind === 'sphere') {
          draw.drawSphere(this.scratchPos, body.shape.radius + 0.015, col, 16);
        } else if (body.shape.kind === 'capsule') {
          this.scratchHalf.set(
            body.shape.radius + 0.012,
            body.shape.halfHeight + body.shape.radius + 0.012,
            body.shape.radius + 0.012,
          );
          draw.drawOrientedBox(this.scratchPos, this.scratchHalf, this.scratchRot, col);
        }
      }

      const snap = physics.getDebugSnapshot();
      for (let i = 0; i < snap.contacts.length; i++) {
        const c = snap.contacts[i];
        if (!c) continue;
        draw.drawCross(c.point, 0.16, COLOR_CONTACT);
        draw.drawRay(c.point, c.normal, 0.42, COLOR_CONTACT);
      }
    }

    if (this.showAABBs) {
      for (let i = 0; i < visibleItems.length; i++) {
        const item = visibleItems[i];
        if (!item || item.node.id === 'ground-plane' || item.node.id.startsWith('terrain-chunk')) {
          continue;
        }
        draw.drawAABB(item.node.worldBounds, COLOR_AABB);
      }
    }

    if (
      (this.showColliders || this.showAABBs || this.showAxes) &&
      this.lastRayOrigin &&
      this.lastRayDir &&
      performance.now() < this.lastRayExpiresMs
    ) {
      draw.drawRay(this.lastRayOrigin, this.lastRayDir, this.lastRayLength, COLOR_RAY);
      const hitPt: Vec3Like = {
        x: this.lastRayOrigin.x + this.lastRayDir.x * this.lastRayLength,
        y: this.lastRayOrigin.y + this.lastRayDir.y * this.lastRayLength,
        z: this.lastRayOrigin.z + this.lastRayDir.z * this.lastRayLength,
      };
      draw.drawCross(hitPt, 0.25, COLOR_RAY);
    }

    if (draw.vertexCount < 2) return null;
    return {
      vertices: draw.getVertexSlice(),
      vertexCount: draw.vertexCount,
      depthTest: true,
    };
  }

  public renderSparkline(canvas: HTMLCanvasElement, profiler: FrameProfiler): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const count = profiler.copyFrameTimeHistory(this.sparkHistory);

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(10, 16, 28, 0.85)';
    ctx.fillRect(0, 0, w, h);

    const maxMs = 40;
    // 16.6ms (60 FPS) & 33.3ms (30 FPS) guides
    const y60 = h - (16.67 / maxMs) * h;
    const y30 = h - (33.33 / maxMs) * h;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, y60);
    ctx.lineTo(w, y60);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.32)';
    ctx.beginPath();
    ctx.moveTo(0, y30);
    ctx.lineTo(w, y30);
    ctx.stroke();

    if (count < 2) return;

    const stepX = w / Math.max(1, this.sparkHistory.length - 1);
    const offsetX = w - (count - 1) * stepX;

    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const ms = Math.min(maxMs, this.sparkHistory[i] ?? 0);
      const x = offsetX + i * stepX;
      const y = h - (ms / maxMs) * (h - 2) - 1;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.lineTo(w, h);
    ctx.lineTo(offsetX, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.fill();
  }

  public runFullAudit(
    scene: Scene,
    assets: AssetManager,
    renderStats: Readonly<FrameRenderStats>,
    profile: FrameProfileSummary,
  ): string {
    const snapshots: {
      id: string;
      name: string;
      worldMatrix: typeof scene.root.worldMatrix;
      worldBounds: typeof scene.root.worldBounds;
    }[] = [];
    scene.root.traverse((node) => {
      snapshots.push({
        id: node.id,
        name: node.name,
        worldMatrix: node.worldMatrix,
        worldBounds: node.worldBounds,
      });
    });

    const sceneReport = auditSceneSnapshot(snapshots, {
      drawCalls: renderStats.drawCalls,
      triangles: renderStats.triangles,
      totalGpuMemoryBytes: profile.totalGpuMemoryBytes,
    });

    let weldedSummary = '';
    const glb = assets.get<GltfAsset>('procedural://ure-showcase.glb');
    if (glb) {
      const gltfAudit = inspectGltfAsset(glb);
      const firstMesh = glb.meshes[0];
      if (firstMesh) {
        const opt = optimizeMeshGeometry(firstMesh);
        weldedSummary = ` · GLB ${gltfAudit.totalTriangles}△ (可焊 ${opt.originalVertices}→${opt.optimizedVertices}V)`;
      }
    }

    const assetStats = assets.getStats();
    const gpuMb = (profile.totalGpuMemoryBytes / (1024 * 1024)).toFixed(2);
    const statusLabel = sceneReport.passed ? '通过' : `异常(${sceneReport.errorCount}E)`;
    return `场景体检${statusLabel}：${sceneReport.checkedNodes} 节点 · ${sceneReport.warningCount}W · 资产 ${assetStats.cachedCount} 项 (${Math.round(assetStats.estimatedBytes / 1024)}KB) · GPU ${gpuMb}MB${weldedSummary}`;
  }
}
