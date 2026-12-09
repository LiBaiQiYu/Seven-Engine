import { type EngineContext, type EngineModule, createModuleToken } from '@ure/core';
import { DebugDrawBuffer } from './debug-draw';
import { FrameProfiler } from './profiler';

export interface IDebugService {
  readonly draw: DebugDrawBuffer;
  readonly profiler: FrameProfiler;
  enabled: boolean;
  clearFrame(): void;
  dispose(): void;
}

export class DebugService implements IDebugService {
  public readonly draw: DebugDrawBuffer;
  public readonly profiler: FrameProfiler;
  public enabled = true;

  public constructor(lineCapacity: number = 1024, historyCapacity: number = 120) {
    this.draw = new DebugDrawBuffer(lineCapacity);
    this.profiler = new FrameProfiler(historyCapacity);
  }

  public clearFrame(): void {
    this.draw.clear();
  }

  public dispose(): void {
    this.draw.clear();
    this.profiler.reset();
  }
}

export const DEBUG_TOKEN = createModuleToken<IDebugService>(
  'ure.debug.service',
  'Optional debug wireframe drawer and frame performance profiler',
);

export class DebugModule implements EngineModule {
  public readonly name = 'debug';
  public readonly provides = [DEBUG_TOKEN] as const;

  private service: DebugService | null = null;

  public initialize(context: EngineContext): void {
    this.service = new DebugService();
    context.registerService(DEBUG_TOKEN, this.service);
  }

  public dispose(): void {
    this.service?.dispose();
    this.service = null;
  }
}
