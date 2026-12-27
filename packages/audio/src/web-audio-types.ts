export interface WebAudioParamLike {
  value: number;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): void;
  setValueAtTime?(value: number, startTime: number): void;
  linearRampToValueAtTime?(value: number, endTime: number): void;
  cancelScheduledValues?(cancelTime: number): void;
}

export interface WebAudioNodeLike {
  connect(destination: WebAudioNodeLike): unknown;
  disconnect?(): void;
}

export interface WebAudioGainNodeLike extends WebAudioNodeLike {
  readonly gain: WebAudioParamLike;
}

export interface WebAudioStereoPannerLike extends WebAudioNodeLike {
  readonly pan: WebAudioParamLike;
}

export interface WebAudioBiquadFilterLike extends WebAudioNodeLike {
  type: string;
  readonly frequency: WebAudioParamLike;
  readonly Q: WebAudioParamLike;
}

export interface WebAudioPannerNodeLike extends WebAudioNodeLike {
  panningModel: string;
  distanceModel: string;
  refDistance: number;
  maxDistance: number;
  rolloffFactor: number;
  positionX?: WebAudioParamLike | undefined;
  positionY?: WebAudioParamLike | undefined;
  positionZ?: WebAudioParamLike | undefined;
  setPosition?(x: number, y: number, z: number): void;
}

export interface WebAudioConvolverNodeLike extends WebAudioNodeLike {
  buffer: WebAudioBufferLike | null;
  normalize: boolean;
}

export interface WebAudioCompressorNodeLike extends WebAudioNodeLike {
  readonly threshold: WebAudioParamLike;
  readonly knee: WebAudioParamLike;
  readonly ratio: WebAudioParamLike;
  readonly attack: WebAudioParamLike;
  readonly release: WebAudioParamLike;
}

export interface WebAudioBufferLike {
  readonly duration: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface WebAudioBufferSourceLike extends WebAudioNodeLike {
  buffer: WebAudioBufferLike | null;
  loop: boolean;
  readonly playbackRate: WebAudioParamLike;
  onended: (() => void) | null;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
}

export interface WebAudioAudioListenerLike {
  positionX?: WebAudioParamLike | undefined;
  positionY?: WebAudioParamLike | undefined;
  positionZ?: WebAudioParamLike | undefined;
  forwardX?: WebAudioParamLike | undefined;
  forwardY?: WebAudioParamLike | undefined;
  forwardZ?: WebAudioParamLike | undefined;
  upX?: WebAudioParamLike | undefined;
  upY?: WebAudioParamLike | undefined;
  upZ?: WebAudioParamLike | undefined;
  setPosition?(x: number, y: number, z: number): void;
  setOrientation?(x: number, y: number, z: number, xUp: number, yUp: number, zUp: number): void;
}

export interface WebAudioContextLike {
  readonly sampleRate: number;
  readonly currentTime: number;
  readonly state: string;
  readonly destination: WebAudioNodeLike;
  readonly listener?: WebAudioAudioListenerLike | undefined;
  createGain(): WebAudioGainNodeLike;
  createStereoPanner?(): WebAudioStereoPannerLike;
  createBiquadFilter?(): WebAudioBiquadFilterLike;
  createPanner?(): WebAudioPannerNodeLike;
  createConvolver?(): WebAudioConvolverNodeLike;
  createDynamicsCompressor?(): WebAudioCompressorNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): WebAudioBufferLike;
  createBufferSource(): WebAudioBufferSourceLike;
  decodeAudioData?(audioData: ArrayBuffer): Promise<WebAudioBufferLike>;
  resume?(): Promise<void>;
  suspend?(): Promise<void>;
  close?(): Promise<void>;
}
