#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flag = process.argv.indexOf('--target');
const target = flag >= 0 ? process.argv[flag + 1] : execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m)?.[1];
if (!target) throw new Error('Supply --target <Rust target>, or install Rust stable.');
const goos = target.includes('windows') ? 'windows' : target.includes('linux') ? 'linux' : target.includes('darwin') ? 'darwin' : null;
const goarch = target.startsWith('x86_64') ? 'amd64' : target.startsWith('aarch64') ? 'arm64' : null;
if (!goos || !goarch) throw new Error(`Unsupported desktop target: ${target}`);
const version = execFileSync('go', ['version'], { encoding: 'utf8' });
if (!/^go version go\d+\.\d+/.test(version)) throw new Error('The Go programming language toolchain is required.');
const out = join(root, 'src-tauri', 'binaries', `ForgeCore-${target}${goos === 'windows' ? '.exe' : ''}`);
mkdirSync(dirname(out), { recursive: true });
execFileSync('go', ['build', '-buildvcs=false', '-trimpath', '-ldflags=-s -w', '-o', out, '.'], {
  cwd: join(root, 'engine'), stdio: 'inherit', env: { ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0' }
});
const hash = createHash('sha256').update(readFileSync(out)).digest('hex');
writeFileSync(`${out}.sha256.txt`, `${hash}  ${out.split(/[\\/]/).at(-1)}\n`);
console.log(`Built matched save engine for ${target}.`);

