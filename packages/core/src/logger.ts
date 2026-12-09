/**
 * Instance-scoped structured logger with pluggable `LogSink` (zero global singleton).
 */

export const LogLevel = {
  Debug: 0,
  Info: 1,
  Warn: 2,
  Error: 3,
  Silent: 4,
} as const;

export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

export interface LogEntry {
  readonly level: LogLevel;
  readonly scope: string;
  readonly message: string;
  readonly data?: Readonly<Record<string, unknown>> | undefined;
  readonly timestampMs: number;
}

export interface LogSink {
  write(entry: LogEntry): void;
}

interface ConsoleLike {
  debug?(...args: unknown[]): void;
  info?(...args: unknown[]): void;
  warn?(...args: unknown[]): void;
  error?(...args: unknown[]): void;
  log?(...args: unknown[]): void;
}

function getRuntimeConsole(): ConsoleLike | undefined {
  const candidate = (globalThis as { console?: unknown }).console;
  if (typeof candidate === 'object' && candidate !== null) {
    return candidate as ConsoleLike;
  }
  return undefined;
}

const LEVEL_LABELS: Readonly<Record<LogLevel, string>> = {
  [LogLevel.Debug]: 'DEBUG',
  [LogLevel.Info]: 'INFO',
  [LogLevel.Warn]: 'WARN',
  [LogLevel.Error]: 'ERROR',
  [LogLevel.Silent]: 'SILENT',
};

/** Default sink writing formatted entries to runtime console if available. */
export class ConsoleLogSink implements LogSink {
  public write(entry: LogEntry): void {
    const runtimeConsole = getRuntimeConsole();
    if (!runtimeConsole) return;
    const prefix = `[URE][${LEVEL_LABELS[entry.level]}][${entry.scope}] ${entry.message}`;
    const args: unknown[] = entry.data !== undefined ? [prefix, entry.data] : [prefix];

    switch (entry.level) {
      case LogLevel.Debug:
        (runtimeConsole.debug ?? runtimeConsole.log)?.(...args);
        break;
      case LogLevel.Info:
        (runtimeConsole.info ?? runtimeConsole.log)?.(...args);
        break;
      case LogLevel.Warn:
        (runtimeConsole.warn ?? runtimeConsole.log)?.(...args);
        break;
      case LogLevel.Error:
        (runtimeConsole.error ?? runtimeConsole.log)?.(...args);
        break;
      case LogLevel.Silent:
        break;
    }
  }
}

/** In-memory sink for deterministic unit tests and diagnostics inspection. */
export class MemoryLogSink implements LogSink {
  public readonly entries: LogEntry[] = [];

  public write(entry: LogEntry): void {
    this.entries.push(entry);
  }

  public clear(): void {
    this.entries.length = 0;
  }
}

export class Logger {
  private readonly scope: string;
  private readonly sink: LogSink;
  private readonly levelHolder: { level: LogLevel };
  private readonly nowFn: () => number;

  public constructor(
    scope: string = 'Engine',
    level: LogLevel = LogLevel.Info,
    sink: LogSink = new ConsoleLogSink(),
    nowFn: () => number = () => Date.now(),
    sharedLevelHolder?: { level: LogLevel },
  ) {
    this.scope = scope;
    this.sink = sink;
    this.nowFn = nowFn;
    this.levelHolder = sharedLevelHolder ?? { level };
  }

  public getLevel(): LogLevel {
    return this.levelHolder.level;
  }

  public setLevel(level: LogLevel): void {
    this.levelHolder.level = level;
  }

  /** Create a child logger sharing level & sink with an extended scope name. */
  public child(subScope: string): Logger {
    const nextScope = this.scope.length > 0 ? `${this.scope}:${subScope}` : subScope;
    return new Logger(nextScope, this.levelHolder.level, this.sink, this.nowFn, this.levelHolder);
  }

  public log(level: LogLevel, message: string, data?: Readonly<Record<string, unknown>>): void {
    if (level < this.levelHolder.level || this.levelHolder.level === LogLevel.Silent) {
      return;
    }
    this.sink.write({
      level,
      scope: this.scope,
      message,
      data,
      timestampMs: this.nowFn(),
    });
  }

  public debug(message: string, data?: Readonly<Record<string, unknown>>): void {
    this.log(LogLevel.Debug, message, data);
  }

  public info(message: string, data?: Readonly<Record<string, unknown>>): void {
    this.log(LogLevel.Info, message, data);
  }

  public warn(message: string, data?: Readonly<Record<string, unknown>>): void {
    this.log(LogLevel.Warn, message, data);
  }

  public error(message: string, data?: Readonly<Record<string, unknown>>): void {
    this.log(LogLevel.Error, message, data);
  }
}
