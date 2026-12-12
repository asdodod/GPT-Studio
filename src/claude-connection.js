import path from 'node:path';
import { capture } from './process.js';
import { claudeEnvironment, findClaude, withoutProviderKeys } from './providers.js';

const nativeEnvironment = () => claudeEnvironment(withoutProviderKeys(process.env));

export async function claudeAuthStatus(cli, run = capture) {
  if (!cli) return { installed: false, loggedIn: false };
  try {
    const result = await run(cli.file, [...cli.prefix, 'auth', 'status'], { timeout: 5000, env: nativeEnvironment() });
    const status = JSON.parse(result.stdout);
    return { installed: true, loggedIn: result.code === 0 && status.loggedIn === true };
  } catch {
    return { installed: true, loggedIn: false };
  }
}

async function installClaude(cwd, signal) {
  if (process.platform !== 'win32') throw new Error('CLAUDE_MANUAL_INSTALL');
  const winget = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'winget.exe');
  let result;
  try {
    result = await capture(winget, [
      'install', '--id', 'Anthropic.ClaudeCode', '--exact', '--source', 'winget', '--scope', 'user',
      '--silent', '--disable-interactivity', '--accept-package-agreements', '--accept-source-agreements'
    ], { cwd, timeout: 300000, env: nativeEnvironment(), signal });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES') throw new Error('CLAUDE_WINGET_UNAVAILABLE');
    if (signal?.aborted) throw error;
    throw new Error('CLAUDE_INSTALL_FAILED');
  }
  if (result.code) throw new Error('CLAUDE_INSTALL_FAILED');
}

async function terminalLogin(cli, cwd, signal) {
  const env = { ...nativeEnvironment(), GPT_STUDIO_CLAUDE_LOGIN_FILE: cli.file };
  if (process.platform !== 'win32') {
    // The Windows desktop release launches a native console. Other platforms
    // can still reuse an existing CLI login or an Anthropic API key.
    throw new Error('CLAUDE_MANUAL_LOGIN');
  }
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = [
    '$ErrorActionPreference = "Stop"',
    '$process = Start-Process -FilePath $env:GPT_STUDIO_CLAUDE_LOGIN_FILE -ArgumentList @("auth", "login") -WindowStyle Normal -PassThru -Wait',
    'exit $process.ExitCode'
  ].join('\n');
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  return capture(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { cwd, env, timeout: 600000, signal });
}

export async function connectClaude({ cwd, signal, progress, resolve = findClaude, install = installClaude, login = terminalLogin, status = claudeAuthStatus }) {
  let cli = await resolve();
  if (!cli) {
    progress('installing');
    await install(cwd, signal);
    cli = await resolve();
    if (!cli) throw new Error('CLAUDE_INSTALL_FAILED');
  }
  signal?.throwIfAborted();
  if ((await status(cli)).loggedIn) return;
  signal?.throwIfAborted();
  progress('login');
  let result;
  try { result = await login(cli, cwd, signal); }
  catch (error) { if (signal?.aborted || error.message === 'CLAUDE_MANUAL_LOGIN') throw error; throw new Error('CLAUDE_LOGIN_FAILED'); }
  signal?.throwIfAborted();
  if (!(await status(cli)).loggedIn) throw new Error(result.code ? 'CLAUDE_LOGIN_FAILED' : 'CLAUDE_LOGIN_INCOMPLETE');
}
