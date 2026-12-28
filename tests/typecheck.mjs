import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

// 检查交付文件中的原始脚本，保留 HTML 行号方便定位。
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/);
if (!script) throw new Error('index.html 中没有内联脚本');
const prefix = '\n'.repeat(html.slice(0, script.index).split('\n').length - 1);
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const dir = mkdtempSync(join(tmpdir(), 'dry-deng-eye-'));
try {
  const path = join(dir, 'index.js');
  writeFileSync(path, prefix + script[1]);
  const result = spawnSync(process.execPath, [
    tsc, '--allowJs', '--checkJs', '--strict', '--noEmit', '--target', 'es2022', path,
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
