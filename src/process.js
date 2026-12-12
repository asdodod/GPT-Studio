import { spawn } from 'node:child_process';

export function killTree(child) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); }
  }
}
export function capture(file, args, { timeout = 15000, input, cwd, env, signal, limit = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const child = spawn(file, args, { cwd, env: env || process.env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const timer = setTimeout(() => { killTree(child); finish(new Error('Process timed out')); }, timeout);
    const abort = () => { killTree(child); finish(signal.reason); };
    signal?.addEventListener('abort', abort, { once: true });
    function finish(error, result) { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(result); }
    child.on('error', e => finish(e));
    child.stdout.on('data', b => { out += b; if (out.length > limit) { killTree(child); finish(new Error('Process output too large')); } });
    child.stderr.on('data', b => { err = (err + b).slice(-limit); });
    child.on('close', code => finish(null, { code, stdout: out, stderr: err }));
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}
