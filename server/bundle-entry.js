// Точка входа для скомпилированного EXE (bun build --compile).
// До импорта сервера помечаем бандл: util.js переключит DATA на %APPDATA%
// и включит встроенную статику вместо файловой системы.
globalThis.__BUNDLED__ = true;

// В GUI-подсистеме Windows у процесса нет валидного stdout/stderr —
// глушим stdio, чтобы записи не роняли лаунчер. Логи пишутся в файл.
try {
  const sink = {
    write: () => true, writev: () => true, end: () => {}, cork: () => {}, uncork: () => {},
    on: () => {}, once: () => {}, emit: () => false, removeListener: () => {},
    isTTY: false, isRaw: false, hasColors: () => false, getColumns: () => 80, fd: -1,
  };
  process.stdout = sink;
  process.stderr = sink;
} catch { /* не критично */ }

await import('./index.js');
