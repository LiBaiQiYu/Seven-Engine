/// <reference lib="webworker" />
import { createProceduralPbrTextures, type ProceduralMaterialPreset } from '@ure/renderer-core';
import {
  generateDireBotanicalCardBuffers,
  type DireLeafCardStyle,
} from './env-assets/dire-vegetation-library';
import { createRefactoredDualBiomeGroundAtlas } from './env-assets/ground-material-library';
import {
  generateGeologicalCliffBuffers,
  type GeologicalCliffStyle,
} from './env-assets/rock-material-library';
import {
  generateBotanicalLeafCardBuffers,
  type LeafClusterStyle,
} from './env-assets/vegetation-asset-library';

export type TexBakeJob =
  | { readonly kind: 'ground-atlas'; readonly size: number }
  | { readonly kind: 'cliff'; readonly style: GeologicalCliffStyle; readonly size: number }
  | { readonly kind: 'leaf'; readonly style: LeafClusterStyle; readonly size: number }
  | { readonly kind: 'dire-leaf'; readonly style: DireLeafCardStyle; readonly size: number }
  | { readonly kind: 'core-pbr'; readonly preset: ProceduralMaterialPreset; readonly size: number };

export interface BakedGroundAtlasPayload {
  readonly kind: 'ground-atlas';
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly albedoData: Uint8Array;
  readonly nhData: Uint8Array;
}

export interface BakedPbrBuffersPayload {
  readonly kind: 'cliff' | 'leaf' | 'dire-leaf' | 'core-pbr';
  readonly size: number;
  readonly albedoData: Uint8Array;
  readonly normalData: Uint8Array;
  readonly mrData: Uint8Array;
}

export type BakedTexPayload = BakedGroundAtlasPayload | BakedPbrBuffersPayload;

export interface TexBakeWorkerRequest {
  readonly id: number;
  readonly job: TexBakeJob;
}

export type TexBakeWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly payload: BakedTexPayload }
  | { readonly id: number; readonly ok: false; readonly error: string };

function asUint8(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  throw new Error('Expected Uint8Array procedural texture buffer');
}

export function executeTexBakeJob(job: TexBakeJob): BakedTexPayload {
  switch (job.kind) {
    case 'ground-atlas': {
      const atlas = createRefactoredDualBiomeGroundAtlas('sw.p0.ground', job.size, 8);
      return {
        kind: 'ground-atlas',
        width: atlas.albedoAtlas.width,
        height: atlas.albedoAtlas.height,
        tileSize: atlas.tileSize,
        albedoData: asUint8(atlas.albedoAtlas.data),
        nhData: asUint8(atlas.normalHeightAtlas.data),
      };
    }
    case 'cliff': {
      const buf = generateGeologicalCliffBuffers(job.style, job.size);
      return {
        kind: 'cliff',
        size: buf.size,
        albedoData: buf.albedoData,
        normalData: buf.normalData,
        mrData: buf.mrData,
      };
    }
    case 'leaf': {
      const buf = generateBotanicalLeafCardBuffers(job.style, job.size);
      return {
        kind: 'leaf',
        size: buf.size,
        albedoData: buf.albedoData,
        normalData: buf.normalData,
        mrData: buf.mrData,
      };
    }
    case 'dire-leaf': {
      const buf = generateDireBotanicalCardBuffers(job.style, job.size);
      return {
        kind: 'dire-leaf',
        size: buf.size,
        albedoData: buf.albedoData,
        normalData: buf.normalData,
        mrData: buf.mrData,
      };
    }
    case 'core-pbr': {
      const set = createProceduralPbrTextures(`sw.wk.${job.preset}`, job.preset, job.size);
      return {
        kind: 'core-pbr',
        size: set.albedo.width,
        albedoData: asUint8(set.albedo.data),
        normalData: asUint8(set.normal.data),
        mrData: asUint8(set.metallicRoughness.data),
      };
    }
  }
}

function collectTransferables(payload: BakedTexPayload): ArrayBuffer[] {
  const unique = new Set<ArrayBuffer>();
  const add = (arr: Uint8Array): void => {
    const buf = arr.buffer;
    if (buf instanceof ArrayBuffer) unique.add(buf);
  };
  if (payload.kind === 'ground-atlas') {
    add(payload.albedoData);
    add(payload.nhData);
  } else {
    add(payload.albedoData);
    add(payload.normalData);
    add(payload.mrData);
  }
  return Array.from(unique);
}

const isDedicatedWorker =
  typeof DedicatedWorkerGlobalScope !== 'undefined' &&
  typeof self !== 'undefined' &&
  self instanceof DedicatedWorkerGlobalScope;

if (isDedicatedWorker) {
  self.addEventListener('message', (event: MessageEvent<TexBakeWorkerRequest>) => {
    const { id, job } = event.data;
    try {
      const payload = executeTexBakeJob(job);
      const reply: TexBakeWorkerResponse = { id, ok: true, payload };
      self.postMessage(reply, collectTransferables(payload));
    } catch (err) {
      const reply: TexBakeWorkerResponse = {
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(reply);
    }
  });
}
