'use strict';

const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { codes, start } = require('./index.cjs');

const modes = {
  smoke: {
    cases: ['85d407', '9ebd76', '30fab6', '5f96cc'],
    gestures: ['click'],
    repetitions: 1,
  },
  full: {
    cases: codes,
    gestures: ['click', 'type', 'enter-button', 'enter-field'],
    repetitions: 2,
  },
};
const sha256 = (input) => createHash('sha256').update(input).digest('hex');

function prepare(output) {
  if (!output) return fs.mkdtempSync(path.join(os.tmpdir(), 'humantest-sqlite-'));
  const root = path.resolve(output);
  const relative = path.relative(__dirname, root);
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('Choisir une sortie hors des sources du banc.');
  }
  fs.mkdirSync(root, { mode: 0o700 });
  return root;
}

async function run(mode, output, sqlite) {
  const profile = modes[mode];
  const bundle = path.resolve(__dirname, '../../skills/humantest/scripts/humantest.cjs');
  if (!fs.existsSync(bundle))
    throw new Error('Bundle absent. Exécuter npm run build à la racine de HumanTest.');
  const engineHash = sha256(fs.readFileSync(bundle));
  const engine = require(bundle);
  if (sha256(fs.readFileSync(bundle)) !== engineHash) throw new Error('Bundle modifié pendant le chargement.');
  const root = prepare(output);
  const startedAt = new Date().toISOString();
  console.log('Dossier de la passe', root);
  const browser = await chromium.launch({ headless: true });
  const data = {
    version: '1',
    mode,
    startedAt,
    node: process.version,
    chromium: browser.version(),
    engine: { version: engine.VERSION, sha256: engineHash },
    source: sqlite ? 'test-database' : 'url-only',
    settings: null,
    byCode: {},
  };
  try {
    for (const [i, code] of profile.cases.entries()) {
      const app = await start(code, root);
      try {
        // Both profiles keep the same settings. The optional SQLite mode
        // supplies a disposable project folder. No filename, table or query
        // is supplied to HumanTest by the application or comparator.
        const database = sqlite
          ? require('./witness.cjs')(app.directory, engine.discoverTestDatabase(app.directory))
          : undefined;
        const options = {
          ...engine.optionsFor(app.url),
          database,
          gestures: [...profile.gestures],
          repetitions: profile.repetitions,
        };
        const { gestures, repetitions, fullWindow, observationMs, settleMs, actionMs } = options;
        data.settings ||= { gestures, repetitions, fullWindow, observationMs, settleMs, actionMs };
        data.byCode[code] = await engine.audit(browser, options);
      } finally {
        await app.close();
      }
      console.log(i + 1 + '/' + profile.cases.length, code, data.byCode[code].elapsedMs + ' ms');
    }
  } finally {
    await browser.close();
  }
  data.endedAt = new Date().toISOString();
  const frozen = JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync(path.join(root, 'report.json'), frozen, { flag: 'wx' });
  fs.writeFileSync(path.join(root, 'report.sha256'), sha256(frozen) + '\n', { flag: 'wx' });

  // The independent checker starts only after all reports are frozen.
  const checker = spawnSync(process.execPath, [path.join(__dirname, 'oracle', 'compare.cjs'), root], {
    cwd: __dirname,
    windowsHide: true,
    stdio: 'inherit',
  });
  if (checker.error) throw checker.error;
  process.exitCode = checker.status ?? 1;
}

const args = process.argv.slice(2);
const sqlite = args[1] === '--sqlite';
if (sqlite) args.splice(1, 1);
const [mode, option, output, ...extra] = args;
if (!Object.hasOwn(modes, mode) || (option !== undefined && (option !== '--out' || !output)) || extra.length) {
  console.error('node run.cjs smoke|full [--sqlite] [--out NOUVEAU_DOSSIER]');
  process.exitCode = 1;
} else {
  run(mode, output, sqlite).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
