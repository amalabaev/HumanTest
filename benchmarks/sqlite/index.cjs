'use strict';

const { fork } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const codes = Object.freeze([
  '4761e2',
  '3884f5',
  '9ebd76',
  'e6e8c7',
  '5f96cc',
  '83cea4',
  'c60018',
  'a0c08d',
  '30fab6',
  '466216',
  '268669',
  'a4eb5a',
  '2a0078',
  'db013f',
  '0c1761',
  '85d407',
]);

function spawnServer(code, directory, phase) {
  const child = fork(path.join(__dirname, 'apps', 'service.cjs'), [code, directory, phase], {
    cwd: __dirname,
    execArgv: [],
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  // Resolve even on a premature exit. close() propagates the underlying fault.
  const done = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('exit', (status, signal) => {
      resolve(status === 0 ? null : new Error('Arrêt du service local (' + (signal || status) + ')'));
    });
  });
  async function finish() {
    const timer = setTimeout(() => child.kill(), 15000);
    try {
      const error = await done;
      if (error) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  return { child, done, finish };
}

async function start(code, root) {
  if (!codes.includes(code)) throw new TypeError('Code inconnu');
  const output = root ? path.resolve(root) : fs.mkdtempSync(path.join(os.tmpdir(), 'humantest-sqlite-'));
  const directory = path.join(output, 'records', code);
  fs.mkdirSync(path.dirname(directory), { recursive: true, mode: 0o700 });
  // Reserve one database per code and session. Never overwrite another run.
  fs.mkdirSync(directory, { mode: 0o700 });
  const meta = {
    protocol: 'ht-crosscheck/1.0',
    code,
    startedAt: new Date().toISOString(),
    node: process.version,
  };
  function record(fields) {
    Object.assign(meta, fields);
    fs.writeFileSync(path.join(directory, 'instance.json'), JSON.stringify(meta, null, 2) + '\n');
  }
  record({ state: 'starting' });
  const active = spawnServer(code, directory, 'active');
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      active.child.kill();
      reject(new Error('Délai de démarrage du service dépassé'));
    }, 15000);
    active.child.once('message', (data) => {
      clearTimeout(timer);
      if (data?.url) resolve(data.url);
      else {
        active.child.kill();
        reject(new Error('Réponse de démarrage inattendue'));
      }
    });
    active.done.then((error) => {
      clearTimeout(timer);
      reject(error || new Error('Service interrompu'));
    });
  });
  record({ url, pid: active.child.pid, state: 'open' });
  let closing;
  async function shutdown() {
    record({ state: 'closing' });
    if (active.child.connected) active.child.send('stop');
    await active.finish();
    const cold = spawnServer(code, directory, 'cold');
    await cold.finish();
    record({ state: 'closed', restartedPid: cold.child.pid, closedAt: new Date().toISOString() });
  }
  return {
    url,
    directory,
    close() {
      return (closing ||= shutdown());
    },
  };
}

module.exports = Object.freeze({ codes, start });
