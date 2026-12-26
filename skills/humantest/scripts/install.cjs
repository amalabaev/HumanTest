#!/usr/bin/env node
'use strict';

// Standalone local installer. Copies only the reviewed files in this
// distribution. An existing installation with any difference is preserved.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { spawnSync } = require('node:child_process');

const files = [
  'SKILL.md',
  'agents/openai.yaml',
  'assets/humantest.svg',
  'references/discovery.md',
  'references/persistence.md',
  'references/playwright.md',
  'scripts/humantest.cjs',
  'scripts/example.cjs',
  'scripts/install.cjs',
  'scripts/service.cjs',
  'scripts/THIRD-PARTY.txt',
];

let fr = process.argv.includes('fr') || Intl.DateTimeFormat().resolvedOptions().locale.startsWith('fr');
const t = (a, b) => (fr ? a : b);
const info = () =>
  [
    'HumanTest · ' + t('Installation locale', 'Local installation'),
    '  node humantest/scripts/install.cjs [--demo] [--lang fr|en] [--skills-dir <dir>] [--offline | --files-only]',
    t(
      'Par défaut, prépare Playwright et Chromium avec téléchargement si nécessaire.',
      'By default, set up Playwright and Chromium, downloading them if needed.',
    ),
    '  --demo        ' +
      t(
        'Tester une application locale temporaire après installation. Rapport HTML dans .humantest/.',
        'Test a temporary local app after setup. Save the HTML report in .humantest/.',
      ),
    '  --skills-dir  ' +
      t(
        'Dossier parent des skills. Par défaut, CODEX_HOME/skills ou ~/.codex/skills.',
        'Parent folder. Defaults to CODEX_HOME/skills or ~/.codex/skills.',
      ),
    '  --offline     ' +
      t(
        'Utiliser seulement les caches npm et Chromium existants.',
        'Use only locally cached npm packages and Chromium.',
      ),
    '  --files-only  ' +
      t(
        'Copier les fichiers sans installer le moteur ni le navigateur. Incompatible avec --demo.',
        'Skip engine and browser setup. Cannot be combined with --demo.',
      ),
    t('Un dossier humantest différent est conservé.', 'A differing humantest directory is preserved.'),
  ].join('\n');

class InstallError extends Error {}
const fail = (a, b) => {
  throw new InstallError(t(a, b));
};

function directory(loc) {
  const stat = fs.lstatSync(loc, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink())
    fail('Un dossier local ordinaire est requis.', 'A regular local folder is required.');
  return true;
}

function contents(root, name) {
  const file = path.join(root, name);
  if (!directory(root) || !directory(path.dirname(file))) return;
  const meta = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!meta?.isFile() || meta.isSymbolicLink() || meta.size > 3 * 1024 * 1024) return;
  return fs.readFileSync(file);
}

function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: false,
      strict: true,
      options: {
        'skills-dir': { type: 'string' },
        demo: { type: 'boolean' },
        offline: { type: 'boolean' },
        'files-only': { type: 'boolean' },
        lang: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values;
  } catch {
    throw new InstallError(info());
  }
  if (args.lang !== undefined) {
    if (!['fr', 'en'].includes(args.lang)) throw new InstallError(info());
    fr = args.lang === 'fr';
  }
  if (args.help) {
    console.log(info());
    return 0;
  }
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13))
    fail('Node.js 22.13 ou plus récent est requis.', 'Use Node.js 22.13 or later.');
  const folder =
    args['skills-dir'] ?? path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'skills');
  if (
    !folder.trim() ||
    /^[\\/]{2}|[\r\n\0]/.test(folder) ||
    ((args.offline || args.demo) && args['files-only'])
  )
    throw new InstallError(info());
  const source = path.resolve(__dirname, '..');
  const parent = path.resolve(folder);
  const target = path.join(parent, 'humantest');
  if (parent === path.parse(parent).root || /^[\\/]{2}/.test(parent)) throw new InstallError(info());
  const payload = new Map();
  for (const name of files) {
    const data = contents(source, name);
    if (!data?.length)
      fail('Archive incomplète. Extrais le dossier entier.', 'Incomplete archive. Extract the entire folder.');
    payload.set(name, data);
  }
  if (!directory(parent)) fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const occupied = () =>
    fail(
      'Une autre version de HumanTest existe déjà. Aucun fichier remplacé. Pour un essai séparé, utilise --skills-dir avec un autre dossier.',
      'A different HumanTest installation already exists. No files were replaced. For a separate trial, use --skills-dir with another folder.',
    );
  const existed = directory(target);
  if (existed) {
    const existing = fs.readdirSync(target, { withFileTypes: true });
    const folders = new Set(files.filter((v) => v.includes('/')).map((v) => v.split('/')[0]));
    for (const item of existing) {
      if (item.isFile() && payload.has(item.name)) continue;
      if (!item.isDirectory() || !folders.has(item.name)) occupied();
      for (const leaf of fs.readdirSync(path.join(target, item.name), { withFileTypes: true })) {
        if (!leaf.isFile() || !payload.has(item.name + '/' + leaf.name)) occupied();
      }
    }
    for (const [name, data] of payload) if (!contents(target, name)?.equals(data)) occupied();
  } else {
    const stage = fs.mkdtempSync(path.join(parent, '.humantest-'));
    let committed = false;
    try {
      for (const [name, data] of payload) {
        const file = path.join(stage, name);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, data, { flag: 'wx', mode: name.endsWith('.cjs') ? 0o700 : 0o600 });
      }
      if (directory(target)) occupied();
      fs.renameSync(stage, target);
      committed = true;
    } finally {
      if (!committed) fs.rmSync(stage, { recursive: true, force: true });
    }
  }
  console.log(
    (existed ? t('Installation identique', 'Already installed') : t('Skill installé', 'Skill installed')) +
      '  ' +
      target,
  );
  if (args['files-only']) return 0;
  // Running setup from the destination ensures the result works without
  // a checkout or node_modules in the source project.
  const language = ['--lang', fr ? 'fr' : 'en'];
  const options = { windowsHide: true, shell: false, stdio: 'inherit' };
  const run = spawnSync(
    process.execPath,
    [
      path.join(target, 'scripts', 'humantest.cjs'),
      'setup',
      ...language,
      ...(args.offline ? ['--offline'] : []),
    ],
    { ...options, cwd: target },
  );
  if (run.error || run.status !== 0)
    fail(
      'Les fichiers sont installés. Relance setup pour préparer le moteur.',
      'Files are installed. Run setup again to prepare the engine.',
    );
  if (args.demo) {
    // Keep reports in the caller's directory, outside the reviewed skill files.
    const relative = path.relative(fs.realpathSync(target), fs.realpathSync('.'));
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
      fail(
        'Skill installé. Relance --demo depuis un dossier extérieur au skill installé.',
        'Skill installed. Run --demo from outside the installed skill directory.',
      );
    const reports = fs.lstatSync('.humantest', { throwIfNoEntry: false });
    if (reports && (!reports.isDirectory() || reports.isSymbolicLink()))
      fail(
        'Skill installé. Relance --demo depuis un dossier où .humantest est absent ou un dossier ordinaire.',
        'Skill installed. Run --demo where .humantest is absent or a regular directory.',
      );
    console.log(t('Démo locale · deux erreurs volontaires', 'Local demo · two intentional bugs'));
    const demo = spawnSync(
      process.execPath,
      [path.join(target, 'scripts', 'example.cjs'), ...language],
      options,
    );
    if (demo.error || demo.status !== 0) {
      console.error(
        t(
          'Le skill reste installé. Relance la commande avec --demo pour réessayer.',
          'The skill is still installed. Repeat the command with --demo to retry.',
        ),
      );
      return demo.status === 1 ? 1 : 3;
    }
  }
  console.log(t('Prêt. Utilise $humantest dans un nouveau chat.', 'Ready. Use $humantest in a new chat.'));
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(
    error instanceof InstallError
      ? error.message
      : t(
          'Installation impossible. Vérifie les fichiers et les droits d’écriture locaux.',
          'Installation failed. Check the files and local write permissions.',
        ),
  );
  process.exitCode = 3;
}
