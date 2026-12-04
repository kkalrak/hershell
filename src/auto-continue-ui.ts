import type { Terminal } from '@xterm/xterm';
import type { PtyApi } from './preload';
import type { Status } from './status';
import { AUTO_QUIET_MS, readyToContinue, type AutoState } from './auto-continue';

export interface AutoItem {
  id: number;
  term: Terminal;
  li: HTMLLIElement;
  title: HTMLSpanElement;
  exited: boolean;
  lastOutput: number;
  auto: AutoState;
  autoSince: number;
  autoPending: boolean;
}

export function showAuto(it: AutoItem) {
  let badge = it.li.querySelector<HTMLSpanElement>('.auto-badge');
  if ((it.auto.enabled || it.auto.error) && !it.exited) {
    if (!badge) { badge = document.createElement('span'); badge.className = 'auto-badge'; it.title.after(badge); }
    badge.textContent = it.auto.error ? '!' : '↻'; badge.title = it.auto.error || `자동 계속 켜짐 · ${it.auto.state}`;
  } else badge?.remove();
}

/** Ignore only dim placeholder cells to the right of an otherwise empty input. */
function continuationLines(it: AutoItem, lines: string[]): string[] {
  const buf = it.term.buffer.active;
  const line = buf.getLine(buf.baseY + buf.cursorY);
  const prefix = line?.translateToString(true, 0, buf.cursorX) ?? '';
  if (!line || !/^\s*[›❯]\s*$/.test(prefix)) return lines;
  for (let x = buf.cursorX; x < line.length; x++) {
    const cell = line.getCell(x);
    if (cell?.getChars().trim() && !cell.isDim()) return lines;
  }
  return [...lines.slice(0, -1), prefix];
}

export function initAutoContinue(api: PtyApi, listEl: HTMLElement, items: ReadonlyMap<number, AutoItem>, focusActive: () => void) {
  let autoTarget: AutoItem | null = null;
  const autoToggle = document.getElementById('auto-toggle') as HTMLButtonElement;
  api.onAutoState((id, state) => { const it = items.get(id); if (it) { it.auto = state; it.autoSince = Date.now(); showAuto(it); } });
  listEl.addEventListener('contextmenu', e => {
    const li = (e.target as HTMLElement).closest<HTMLLIElement>('li[data-shell-id]');
    autoTarget = li ? items.get(Number(li.dataset.shellId)) ?? null : null;
    autoToggle.disabled = !autoTarget || autoTarget.exited;
    autoToggle.textContent = autoTarget?.auto.enabled ? '자동 계속 끄기' : '자동 계속 켜기';
  });
  autoToggle.addEventListener('click', async () => {
    document.getElementById('shell-menu')!.hidden = true;
    const it = autoTarget;
    if (!it || it.exited) return;
    try { it.auto = await api.autoSet(it.id, !it.auto.enabled); showAuto(it); }
    catch (e) { console.error('자동 계속 설정 실패', e); }
    focusActive();
  });

  function cancelWaiting(it: AutoItem, user = false) {
    if (it.auto.state !== 'waiting' && !(user && it.autoPending)) return;
    it.autoPending = false;
    it.auto = { ...it.auto, state: 'working' }; api.autoCancel(it.id); showAuto(it);
  }

  function update(it: AutoItem, lines: string[], status: Status, now: number) {
    if (!it.auto.enabled) return;
    if ((it.auto.state === 'waiting' || it.auto.state === 'working') && (status === 'blocked' || status === 'idle')) {
      it.auto = { ...it.auto, state: 'blocked' }; showAuto(it); api.autoCancel(it.id, true);
    }
    const quiet = now - Math.max(it.lastOutput, it.autoSince);
    if (it.auto.state === 'waiting' && quiet >= AUTO_QUIET_MS && readyToContinue(continuationLines(it, lines), quiet, status)) {
      const version = it.auto.version;
      it.auto = { ...it.auto, state: 'working' }; it.autoPending = true; showAuto(it);
      void api.autoContinue(it.id, version).catch(() => { it.auto.enabled = false; showAuto(it); }).finally(() => { it.autoPending = false; });
    }
  }

  return { cancelWaiting, update };
}
