import { EngineError } from '@ure/core';
import { decodeUtf8 } from './gltf-accessor';
import { type GltfJsonDocument, parseGltfJson } from './gltf-parser';
import type { GltfAsset } from './types';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_JSON_CHUNK = 0x4e4f534a; // 'JSON'
const GLB_BIN_CHUNK = 0x004e4942; // 'BIN\0'

/**
 * Parse a binary glTF 2.0 (`.glb`) `ArrayBuffer` into a backend-agnostic `GltfAsset`.
 */
export function parseGlb(buffer: ArrayBuffer, assetId: string = 'glb-asset'): GltfAsset {
  if (buffer.byteLength < 12) {
    throw new EngineError('Invalid GLB binary: shorter than 12-byte header.', {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }

  const header = new DataView(buffer);
  const magic = header.getUint32(0, true);
  const version = header.getUint32(4, true);
  const totalLength = header.getUint32(8, true);

  if (magic !== GLB_MAGIC) {
    throw new EngineError(`Invalid GLB magic header: 0x${magic.toString(16)}.`, {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }
  if (version !== 2) {
    throw new EngineError(`Unsupported GLB version ${version}. Expected 2.`, {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }
  if (totalLength > buffer.byteLength) {
    throw new EngineError('Truncated GLB binary: declared length exceeds buffer size.', {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }

  let offset = 12;
  let jsonDoc: GltfJsonDocument | null = null;
  let binChunk: Uint8Array | null = null;

  while (offset + 8 <= totalLength) {
    const chunkLength = header.getUint32(offset, true);
    const chunkType = header.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (dataStart + chunkLength > totalLength) {
      throw new EngineError('Truncated GLB chunk.', {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
      });
    }
    const chunkBytes = new Uint8Array(buffer, dataStart, chunkLength);
    if (chunkType === GLB_JSON_CHUNK) {
      jsonDoc = JSON.parse(decodeUtf8(chunkBytes)) as GltfJsonDocument;
    } else if (chunkType === GLB_BIN_CHUNK) {
      binChunk = chunkBytes;
    }
    offset = dataStart + chunkLength;
  }

  if (!jsonDoc) {
    throw new EngineError('GLB binary is missing required JSON chunk.', {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }

  return parseGltfJson(jsonDoc, binChunk ? [binChunk] : [], assetId);
}
