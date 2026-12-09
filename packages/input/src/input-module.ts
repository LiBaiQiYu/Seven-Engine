import { type EngineContext, type EngineModule, createModuleToken } from '@ure/core';
import { InputManager } from './input-manager';

export const INPUT_TOKEN = createModuleToken<InputManager>(
  'ure.input.manager',
  'Unified keyboard/mouse/touch input state manager',
);

export class InputModule implements EngineModule {
  public readonly name = 'input';
  public readonly provides = [INPUT_TOKEN] as const;

  private readonly input: InputManager;
  private unsubPause: (() => void) | null = null;

  public constructor(input: InputManager = new InputManager()) {
    this.input = input;
  }

  public initialize(context: EngineContext): void {
    context.registerService(INPUT_TOKEN, this.input);
    this.unsubPause = context.events.on('engine:paused', () => {
      this.input.resetAll();
    });
    context.logger.info('Input module initialized.');
  }

  public dispose(): void {
    this.unsubPause?.();
    this.unsubPause = null;
    this.input.resetAll();
  }
}
