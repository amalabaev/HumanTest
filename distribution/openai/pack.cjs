#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { lstatSync, readFileSync, writeFileSync } = require('node:fs');
const { isIP } = require('node:net');
const { extname, join } = require('node:path');
const { manifests } = require('./manifest.cjs');
const { version } = require('../../package.json');

class PackageError extends Error {}
const usage = 'node distribution/openai/pack.cjs <settings.json> <nouvelle-archive.zip>';
const common = ['stage', 'schemaVersion', 'mcpURL'];
const links = ['privacyPolicyURL', 'termsOfServiceURL', 'demoRecordingURL', 'examplesBaseURL'];

function requireValue(condition, message) {
  if (!condition) throw new PackageError(message);
}

// This is an offline packaging policy. The publisher must separately check availability,
// ownership, anonymity and the exact challenge URL in the submission portal.
function publicURL(value, name) {
  const message = name + ' doit être une URL HTTPS publique stable, sans secret ni paramètre.';
  requireValue(
    typeof value === 'string' &&
      value.length <= 1024 &&
      /^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~/-]*)?$/i.test(value),
    message,
  );
  const url = URL.parse(value);
  requireValue(url && (url.href === value || url.href === value + '/'), message);
  const host = url.hostname;
  const labels = host.split('.');
  requireValue(
    !isIP(host) &&
      host.length <= 253 &&
      labels.length >= 2 &&
      labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
      /^[a-z]{2,}$/.test(labels.at(-1)),
    message,
  );
  requireValue(
    !/(?:^|\.)(?:example\.(?:com|net|org)|example|invalid|test|localhost|local|lan|internal|home\.arpa|trycloudflare\.com|ngrok-free\.(?:app|dev))$/.test(
      host,
    ),
    message,
  );
  requireValue(
    !url.pathname.includes('//') &&
      !/(?:^|\/)(?:\.env(?:\.|\/|$)|checkpoint(?:\.private)?\.json|(?:report|recheck)\.json|sk-|gh[pousr]_|github_pat_|token\/|secret\/)/i.test(
        url.pathname,
      ),
    message,
  );
  return url.href;
}

function parseSettings(raw) {
  const invalid = 'Paramètres invalides. Utilise le format settings.draft.json ou settings.review.json.';
  requireValue(typeof raw === 'string' && raw.length <= 16_384, invalid);
  raw = raw.replace(/^\uFEFF/, '');
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    throw new PackageError(invalid);
  }
  requireValue(input && typeof input === 'object' && !Array.isArray(input), invalid);
  const keys = Object.keys(input);
  // This flat object has string values only. Count delimiters outside of strings to
  // reject duplicate keys, including escaped spellings, before using any settings.
  requireValue(raw.replace(/"(?:\\.|[^"\\])*"/g, '').split(':').length - 1 === keys.length, invalid);
  const stage = input.stage;
  requireValue(stage === 'draft' || stage === 'review', invalid);
  const allowed = stage === 'draft' ? common : [...common, ...links];
  requireValue(
    keys.every((key) => allowed.includes(key) && typeof input[key] === 'string'),
    invalid,
  );
  const schemaVersion = input.schemaVersion ?? '1.0.0';
  requireValue(['1.0.0', '1.1.0'].includes(schemaVersion), 'Version de schéma inconnue.');
  const settings = { stage, schemaVersion, mcpURL: publicURL(input.mcpURL, 'mcpURL') };
  if (stage === 'review') {
    for (const key of links) settings[key] = publicURL(input[key], key);
    if (!settings.examplesBaseURL.endsWith('/')) settings.examplesBaseURL += '/';
    requireValue(settings.examplesBaseURL.length <= 1000, 'URL de base des exemples trop longue.');
  }
  return settings;
}

function zipBytes(entrypoints) {
  const python = process.platform === 'win32' ? [['python'], ['py', '-3']] : [['python3'], ['python']];
  for (const [command, ...args] of python) {
    const result = spawnSync(command, [...args, '-I', '-B', '-S', join(__dirname, 'archive.py')], {
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 128 * 1024,
      input: JSON.stringify(entrypoints),
    });
    if (result.error?.code === 'ENOENT') continue;
    requireValue(
      result.status === 0 && result.stdout?.subarray(0, 4).equals(Buffer.from('PK\x03\x04', 'ascii')),
      'Impossible de vérifier le ZIP. Vérifie Python 3, la licence et le logo du projet.',
    );
    return result.stdout;
  }
  throw new PackageError('Python 3 est nécessaire pour créer le ZIP avec la bibliothèque standard.');
}

function build(inputPath, outputPath) {
  requireValue(extname(inputPath) === '.json' && extname(outputPath) === '.zip', usage);
  requireValue(/^\d+\.\d+\.\d+$/.test(version), 'Version du projet invalide.');
  const info = lstatSync(inputPath);
  requireValue(info.isFile() && info.size <= 16_384, 'Choisis un petit fichier JSON ordinaire.');
  const config = parseSettings(readFileSync(inputPath, 'utf8'));
  const content = zipBytes(manifests(config, version));
  writeFileSync(outputPath, content, { flag: 'wx', mode: 0o600 });
  return {
    stage: config.stage,
    schemaVersion: config.schemaVersion,
    version,
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
  } else {
    try {
      requireValue(args.length === 2, usage);
      const summary = build(...args);
      console.log(JSON.stringify(summary));
      console.error(
        summary.stage === 'draft'
          ? 'Brouillon sans dossier de revue. Les URL et le service restent à tester.'
          : 'Archive locale de revue. Aucune vérification réseau ni soumission effectuée.',
      );
    } catch (error) {
      // Unknown input and filesystem errors may contain private data or paths.
      console.error(
        error instanceof PackageError
          ? error.message
          : error.code === 'EEXIST'
            ? 'Cette sortie existe déjà. Choisis un nouveau fichier ZIP.'
            : 'Lecture ou écriture impossible. Vérifie les chemins et les permissions.',
      );
      process.exitCode = 1;
    }
  }
}

module.exports = { build, parseSettings };
