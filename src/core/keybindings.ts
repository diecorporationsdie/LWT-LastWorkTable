import { DisposableBase, toDisposable } from './disposable';
import type { Disposable } from './disposable';
import type { CommandRegistry } from './command-registry';
import { eventKeys, normalize } from './keybinding-keys';

/**
 * Горячие клавиши.
 *
 * Зачем это ядру: каждый плагин вешал свой `document.addEventListener('keydown')`,
 * и два плагина с одним сочетанием срабатывали оба — в непредсказуемом порядке.
 * Здесь одна точка перехвата, явный приоритет и видимые конфликты.
 *
 * Формат: `Ctrl+Shift+P`, `F5`, `Mod+K` (`Mod` = Ctrl на Windows/Linux, Cmd на macOS).
 *
 * Разбор сочетаний вынесен в `keybinding-keys.ts` — он без зависимостей и
 * поэтому проверяется в Node. Именно там исправлена независимость от
 * раскладки: `Ctrl+S` в русской раскладке даёт `event.key === 'ы'`.
 */

export interface KeybindingOptions {
  /** Приоритет при конфликте: больше — важнее. По умолчанию 0. */
  readonly priority?: number;
  /** Показывать ли в палитре/меню (по умолчанию `true`). */
  readonly description?: string;
}

interface Binding {
  readonly keys: string;
  readonly command: string;
  readonly owner: string;
  readonly priority: number;
  readonly description?: string;
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export class KeybindingService extends DisposableBase {
  private readonly conflicts: string[] = [];
  /**
   * Стопка привязок по сочетанию: верхняя — действующая.
   *
   * `handle` вызывается на каждое нажатие клавиши в окне, а `list()` — при
   * открытии палитры. Линейный `find` по всем привязкам на каждое нажатие
   * бессмысленен, когда достаточно одного обращения к `Map`.
   *
   * Привязка с большим приоритетом не затирает прежнюю, а встаёт над ней:
   * когда сильная привязка снимается (`history` отпускает `Ctrl+Z` при уходе
   * фокуса из проводника), прежняя снова становится действующей. Без стопки
   * возврат исходного сочетания был бы невозможен.
   */
  private readonly stacks = new Map<string, Binding[]>();

  /**
   * Записано без parameter properties (`constructor(private readonly x)`):
   * модуль импортируется в тестах Node, который снимает типы «стиранием» и
   * такой синтаксис не поддерживает. То же ограничение действует для
   * `module-graph.ts`.
   */
  private readonly commands: CommandRegistry;
  private readonly isMac: boolean;

  constructor(commands: CommandRegistry, isMac: boolean) {
    super();
    this.commands = commands;
    this.isMac = isMac;
  }

  /** Подпись для меню: `ctrl+shift+p` → `Ctrl+Shift+P` (на macOS — `Cmd`). */
  label(keys: string): string {
    return normalize(keys)
      .split('+')
      .map((p) => {
        if (p === 'ctrl') return 'Ctrl';
        if (p === 'meta') return this.isMac ? 'Cmd' : 'Win';
        if (p === 'alt') return this.isMac ? 'Option' : 'Alt';
        if (p === 'shift') return 'Shift';
        if (p.length === 1) return p.toUpperCase();
        return p.charAt(0).toUpperCase() + p.slice(1);
      })
      .join('+');
  }

  /**
   * Зарегистрировать сочетание.
   *
   * Сочетание без модификатора (`F5`, `Escape`) не срабатывает, когда фокус в
   * поле ввода: иначе набор текста в редакторе ломается. Сочетание с Ctrl/Alt/Meta
   * срабатывает всегда — `Ctrl+S` должен сохранять из любого места.
   */
  register(keys: string, command: string, owner: string, options: KeybindingOptions = {}): Disposable {
    const normalized = normalize(keys);
    const stack = this.stacks.get(normalized) ?? [];
    const priority = options.priority ?? 0;
    const conflict = stack[stack.length - 1];
    if (conflict) {
      this.conflicts.push(
        `${keys}: "${command}" (${owner}) перекрывает "${conflict.command}" (${conflict.owner})`,
      );
      if (conflict.priority >= priority) {
        return toDisposable(() => {});
      }
    }

    const binding: Binding = {
      keys: normalized,
      command,
      owner,
      priority,
      description: options.description,
    };
    stack.push(binding);
    this.stacks.set(normalized, stack);
    return toDisposable(() => {
      const current = this.stacks.get(normalized);
      if (!current) return;
      const i = current.indexOf(binding);
      if (i >= 0) current.splice(i, 1);
      if (current.length === 0) this.stacks.delete(normalized);
    });
  }

  /** Единый обработчик. Возвращает `true`, если событие поглощено. */
  handle(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.isComposing) return false;
    const keys = eventKeys(event);
    const stack = this.stacks.get(keys);
    if (!stack) return false;

    const hasModifier = event.ctrlKey || event.altKey || event.metaKey;
    if (!hasModifier && isEditable(event.target)) return false;

    // Сверху вниз: верхняя привязка могла ссылаться на команду, которую уже
    // сняли (плагин выгрузили). Тогда действует следующая в стопке.
    let binding: Binding | undefined;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (this.commands.has(stack[i].command)) {
        binding = stack[i];
        break;
      }
    }
    if (!binding) return false;

    event.preventDefault();
    event.stopPropagation();
    void this.commands.execute(binding.command);
    return true;
  }

  isTaken(keys: string): boolean {
    return this.stacks.has(normalize(keys));
  }

  list(): { readonly keys: string; readonly command: string; readonly owner: string; readonly description?: string }[] {
    const active: Binding[] = [];
    for (const stack of this.stacks.values()) {
      const top = stack[stack.length - 1];
      if (top) active.push(top);
    }
    return active
      .map((b) => ({ keys: b.keys, command: b.command, owner: b.owner, description: b.description }))
      .sort((a, b) => a.keys.localeCompare(b.keys));
  }

  /** Конфликты, обнаруженные при регистрации — для панели диагностики. */
  conflictList(): string[] {
    return [...this.conflicts];
  }

  dispose(): void {
    this.conflicts.length = 0;
    this.stacks.clear();
    super.dispose();
  }
}
