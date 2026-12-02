// Проверка FTB-манифеста до записи файлов в сборку.
export function ftbTargets(targets) {
  const game = targets.find(t => t.name === 'minecraft')?.version || '';
  const mod = targets.find(t => t.type === 'modloader');
  const kind = String(mod?.name || '').toLowerCase();
  if (kind && !['fabric','quilt','forge','neoforge'].includes(kind)) throw new Error(`Загрузчик ${kind} пока не поддерживается`);
  return { game, kind, version:mod?.version || '' };
}
export function ftbFiles(files, instanceId) {
  if (!/^inst_[a-f0-9]+$/.test(instanceId)) throw new Error('Некорректная сборка');
  if (!Array.isArray(files) || files.length > 50000) throw new Error('Некорректный список FTB');
  return files.filter(f => !f.serveronly && !f.optional).map(f => {
    const dir = String(f.path || '').replace(/^\.\//, '').replace(/\\/g,'/');
    const name = String(f.name || '');
    const rel = [dir, name].filter(Boolean).join('/');
    if (!name || name.includes('/') || name.includes('\\') || rel.startsWith('/') || rel.includes(':') || rel.split('/').some(x => !x || x === '.' || x === '..')) throw new Error('Небезопасный путь в FTB');
    if (!/^https:\/\//.test(f.url || '') || !/^[a-f0-9]{40}$/i.test(f.sha1 || '')) throw new Error(`FTB не предоставил ссылку или SHA-1 для ${name}`);
    return { url:f.url, urls:[f.url, ...(f.mirrors || []).filter(x => typeof x === 'string' && /^https:\/\//.test(x))], path:`instances:${instanceId}/game/${rel}`, sha1:f.sha1, size:Number(f.size) || 0 };
  });
}
