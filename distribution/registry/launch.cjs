'use strict';

// Keep user configuration in separate argv slots. Never evaluate a command
// string, forward arbitrary flags or fall back to the client's working folder.
const { spawn } = require('node:child_process');
const path = require('node:path');

function argumentsForServer(values) {
  const [project, url, write, sqlite] = values;
  const boolean = (value) => value === 'true' || value === 'false';
  if (
    values.length !== 4 ||
    !path.isAbsolute(project) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(project)) ||
    !(url === 'auto' || /^https?:\/\//i.test(url)) ||
    !boolean(write) ||
    !boolean(sqlite)
  )
    return null;
  // The server validates the actual directory, loopback URL and private
  // storage location before it opens the stdio transport.
  const args = [path.join(__dirname, 'mcp-local.cjs'), '--project', project];
  if (url !== 'auto') args.push('--url', url);
  if (write === 'true') args.push('--allow-test-data');
  if (sqlite === 'true') args.push('--allow-test-sqlite');
  return args;
}

if (require.main === module) {
  const args = argumentsForServer(process.argv.slice(2));
  if (!args) {
    process.stderr.write(
      'HumanTest · Choose a project, auto or a loopback URL, and both permission settings.\n',
    );
    process.exitCode = 1;
  } else {
    const child = spawn(process.execPath, args, {
      cwd: __dirname,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
    child.once('error', () => {
      process.stderr.write('HumanTest · Could not start the bundled server. Check the Node.js runtime.\n');
      process.exitCode = 1;
    });
    child.once('close', (code) => {
      process.exitCode = code ?? 1;
    });
  }
}

module.exports = { argumentsForServer };
