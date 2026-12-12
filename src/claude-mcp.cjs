const { spawn } = require('node:child_process');

// Claude Code starts stdio servers with an inherited environment.
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN$|OPENROUTER_API_KEY$|DEEPSEEK_API_KEY$)/i.test(key)) delete env[key];
}
const [command, ...args] = process.argv.slice(2);
const server = spawn(command, args, { env, stdio: 'inherit', windowsHide: true });
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.on('exit', code => { process.exitCode = code ?? 1; });
