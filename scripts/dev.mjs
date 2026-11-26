import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(rootDir, 'backend');

const children = [];
let shuttingDown = false;

function pipeLines(stream, prefix, target) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.trim()) target.write(`${prefix} ${buffer}\n`);
  });
}

function launch(name, command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    env: process.env,
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  children.push(child);
  pipeLines(child.stdout, `[${name}]`, process.stdout);
  pipeLines(child.stderr, `[${name}]`, process.stderr);
  child.on('exit', (code, signal) => {
    if (!shuttingDown && code !== 0 && code !== null) {
      console.error(`[${name}] exited with code ${code}${signal ? ` (${signal})` : ''}`);
    }
  });
  return child;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(exitCode), 250);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

launch('api', process.execPath, ['--watch', '--env-file-if-exists=.env', 'src/server.js'], backendDir);
const web = launch('web', process.execPath, [path.join(rootDir, 'node_modules/vite/bin/vite.js'), '--host', '0.0.0.0'], rootDir);

web.on('exit', (code) => {
  shutdown(code ?? 0);
});
