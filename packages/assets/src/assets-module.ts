import { type EngineContext, type EngineModule, createModuleToken } from '@ure/core';
import { AssetManager } from './asset-manager';
import type { AssetFetcher } from './types';

export const ASSETS_TOKEN = createModuleToken<AssetManager>(
  'ure.assets.manager',
  'Reference-counted runtime asset manager',
);

export class AssetsModule implements EngineModule {
  public readonly name = 'assets';
  public readonly provides = [ASSETS_TOKEN] as const;

  private readonly manager: AssetManager;

  public constructor(fetcher?: AssetFetcher) {
    this.manager = new AssetManager(fetcher);
  }

  public initialize(context: EngineContext): void {
    context.registerService(ASSETS_TOKEN, this.manager);
    context.logger.info('AssetManager initialized.');
  }

  public dispose(): void {
    this.manager.clear();
  }
}
