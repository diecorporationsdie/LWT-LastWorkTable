import type { Disposable } from '../disposable';

/** Состояние операции. `failed` хранит текст ошибки для тултипа. */
export type ProgressState = 'running' | 'failed';

/** Снимок операции для подписчиков (statusbar, history). Неизменяемый. */
export interface ProgressInfo {
  readonly id: number;
  /** Кто начал: `plugin:explorer`, `core`, `plugin:statusbar`. */
  readonly owner: string;
  readonly label: string;
  /** 0…1 или `null`, если неизвестно. */
  readonly progress: number | null;
  readonly state: ProgressState;
  readonly error?: string;
  /** Длительность в миллисекундах; у активной — с момента начала. */
  readonly elapsedMs: number;
  readonly startedAt: number;
}

/**
 * Событие шины прогресса. `start` — операция добавлена, `update` — изменена,
 * `done` — успешно завершена и удалена из активных.
 */
export interface ProgressEvent {
  readonly type: 'start' | 'update' | 'done' | 'dismiss';
  readonly entry: ProgressInfo;
}

/**
 * Handle одной операции. Это `Disposable`-подобный объект: `dispose()` = `done()`,
 * поэтому плагин может положить его в `ctx.subscriptions` как страховку.
 */
export interface ProgressHandle extends Disposable {
  readonly id: number;
  /** `update(p)` с `number` 0…1 или `null`. `update()` без аргумента — пульс. */
  update(progress?: number | null): void;
  /** Успешное завершение. Повторные вызовы — no-op. */
  done(): void;
  /** Провал: запись остаётся красной, пока её не снимут. */
  fail(error: unknown): void;
}

/**
 * Сервисная шина прогресса. Ядро не знает конкретных фич (что такое установка
 * плагина или перезапуск LSP): плагины сообщают о своих долгих операциях
 * сами, подписчики (statusbar, history) рисуют.
 *
 * Почему не событие в `EventBus`: жизненный цикл операции — это не факт, а
 * состояние с началом, прогрессом и двумя исходами. Handle даёт структурную
 * гарантию, что `done()`/`fail()` вызовут ровно один раз, а `dispose()`
 * закрывает операцию, если плагин забыл (или выгружен посреди работы).
 *
 * Файл намеренно не импортирует ничего, кроме типов, — его можно поднять в
 * Node-тестах (harness) без сборки, как `module-graph.ts`.
 */
export class ProgressService {
  private nextId = 1;
  private readonly entries = new Map<number, ProgressInfo>();
  private readonly listeners = new Set<(event: ProgressEvent) => void>();
  private readonly timers = new Map<number, ReturnType<typeof setInterval>>();
  private readonly onError: (error: unknown) => void;

  constructor(onError: (error: unknown) => void = (e) => console.error(e)) {
    this.onError = onError;
  }

  /**
   * Начать операцию. Возвращает handle; `dispose()` handle завершает
   * операцию успешно, чтобы она не «висела» после выгрузки плагина.
   */
  begin(owner: string, label: string): ProgressHandle {
    const id = this.nextId++;
    const startedAt = Date.now();
    const entry: ProgressInfo = {
      id,
      owner,
      label: label || 'Операция',
      progress: null,
      state: 'running',
      elapsedMs: 0,
      startedAt,
    };
    this.entries.set(id, entry);
    this.emit({ type: 'start', entry });

    // Секундомер в statusbar: раз в 500 мс обновляем elapsedMs, чтобы
    // пользователь видел, что долгая операция жива. Таймер один на запись и
    // снимается при завершении.
    const timer: ReturnType<typeof setInterval> = setInterval(() => {
      const current = this.entries.get(id);
      if (!current || current.state !== 'running') return;
      this.entries.set(id, {
        ...current,
        elapsedMs: Date.now() - startedAt,
      });
      this.emit({ type: 'update', entry: this.entries.get(id) as ProgressInfo });
    }, 500);
    // В Node таймер не должен держать процесс (тесты).
    const maybeUnref = timer as unknown as { unref?: () => void };
    maybeUnref.unref?.();
    this.timers.set(id, timer);

    let finished = false;
    const finish = (state: ProgressState, error?: unknown): void => {
      if (finished) return;
      finished = true;
      this.clearTimer(id);
      const current = this.entries.get(id);
      if (!current) return;
      const info: ProgressInfo = {
        ...current,
        progress: state === 'failed' ? current.progress : 1,
        state,
        error: error === undefined ? undefined : describe(error),
        elapsedMs: Date.now() - startedAt,
      };
      if (state === 'failed') {
        // Ошибка остаётся в списке: statusbar рисует красный акцент и тултип,
        // пока его снимут через dismiss().
        this.entries.set(id, info);
        this.emit({ type: 'update', entry: info });
      } else {
        this.entries.delete(id);
        this.emit({ type: 'done', entry: info });
      }
    };

    return {
      id,
      update: (progress?: number | null) => {
        if (finished) return;
        const current = this.entries.get(id);
        if (!current) return;
        const next =
          typeof progress === 'number' && Number.isFinite(progress)
            ? Math.max(0, Math.min(1, progress))
            : progress === null
              ? null
              : current.progress;
        const info: ProgressInfo = { ...current, progress: next, elapsedMs: Date.now() - startedAt };
        this.entries.set(id, info);
        this.emit({ type: 'update', entry: info });
      },
      done: () => finish('running'),
      fail: (error: unknown) => finish('failed', error),
      dispose: () => finish('running'),
    };
  }

  /**
   * Подписка на изменения. Падение одного подписчика (синхронное или
   * асинхронное) изолировано и не мешает остальным.
   */
  onDidChange(listener: (event: ProgressEvent) => void): Disposable {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  list(): ProgressInfo[] {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }

  /** Сколько сейчас подписчиков: диагностика утечек (dispose обязан снять). */
  listenerCount(): number {
    return this.listeners.size;
  }

  dismiss(id: number): Promise<void> {
    const current = this.entries.get(id);
    if (!current || current.state !== 'failed') return Promise.resolve();
    this.clearTimer(id);
    this.entries.delete(id);
    // Служебное событие «запись снята»: history/statusbar перерисовываются.
    // Отдельный тип, а не `done`: history не должна писать «успех» о
    // снятой ошибке, а statusbar просто перерисовывает список.
    this.emit({ type: 'dismiss', entry: current });
    return Promise.resolve();
  }

  /** Снять все таймеры и подписчиков (выключение IDE). */
  dispose(): void {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
    this.entries.clear();
    this.listeners.clear();
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) clearInterval(timer);
    this.timers.delete(id);
  }

  private emit(event: ProgressEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        const result = listener(event) as unknown;
        // Асинхронный подписчик не должен превращаться в unhandled rejection.
        if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(result).catch((e: unknown) => this.onError(e));
        }
      } catch (e) {
        this.onError(e);
      }
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Обернуть сервис поиска `fs.tools` так, чтобы долгий поиск появлялся в шине
 * прогресса. Ядро не знает, кто и зачем ищет: берётся только `query` для
 * подписи. Быстрые поиски (быстрее `delayMs`) не мигают лоадером.
 *
 * Возвращает прокси: остальные методы (`watch`, `watchList`) делегируются
 * исходному сервису без изменений.
 */
export function withSearchProgress<T extends { search(options: { query: string }): Promise<unknown> }>(
  tools: T,
  progress: ProgressService,
  delayMs = 200,
): T {
  return new Proxy(tools, {
    get(target, property, receiver) {
      if (property === 'search') {
        return (options: { query: string }) =>
          runWithProgress(
            progress,
            'core',
            `Поиск: ${options?.query ?? ''}`.trim(),
            () => target.search(options),
            { delayMs },
          );
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

/**
 * Обернуть асинхронную задачу в прогресс: операция появляется в шине, пока
 * задача выполняется, и закрывается успехом или ошибкой.
 *
 * `delayMs` — порог показа: быстрый поиск по проекту не должен мигать
 * лоадером на каждый запрос; долгий — обязан стать видимым. Само задание
 * никогда не блокируется ожиданием таймера.
 */
export async function runWithProgress<T>(
  progress: ProgressService | null | undefined,
  owner: string,
  label: string,
  task: () => Promise<T>,
  options: { delayMs?: number } = {},
): Promise<T> {
  if (!progress) return task();
  const delay = Math.max(0, options.delayMs ?? 0);
  // В объекте, а не в замыкании-переменной: TS не отслеживает присваивание
  // из колбэка таймера и сузил бы тип до `never` после `await`.
  const state: { handle: ProgressHandle | null; timer: ReturnType<typeof setTimeout> | null } = {
    handle: null,
    timer: null,
  };
  const start = () => {
    state.timer = null;
    if (!state.handle) state.handle = progress.begin(owner, label);
  };
  if (delay === 0) start();
  else state.timer = setTimeout(start, delay);

  try {
    const result = await task();
    if (state.timer !== null) clearTimeout(state.timer);
    if (state.handle) state.handle.done();
    return result;
  } catch (error) {
    if (state.timer !== null) clearTimeout(state.timer);
    if (state.handle) state.handle.fail(error);
    throw error;
  }
}
