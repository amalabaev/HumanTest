import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import type { Browser } from 'playwright';
import { HumanTestError } from '../core/rules';
import { VERSION } from '../core/types';

export const PW = '1.63.0';
const integrity =
  'sha512-rYCsBF/M5HjUch52bbtVONEFjv6Xu8sm8h72dNlR5bzIE1fvC/bxgspzkjSfU+MweEMmPM8KJebG6nnyxo5mCg==';
const required = createRequire(__filename);

export function supportedNode(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 13);
}
export function cacheHome() {
  return resolve(process.env.HUMANTEST_HOME || join(homedir(), '.cache', 'humantest'));
}
function cacheRoot() {
  return join(cacheHome(), 'playwright-' + PW);
}
function pkg(folder: string): { name?: string; version?: string } {
  try {
    return JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) || {};
  } catch {
    return {};
  }
}
function engineDir(root: string) {
  return join(root, 'node_modules', 'playwright-core');
}
function installed(root: string) {
  const path = engineDir(root),
    info = pkg(path);
  return (
    info.name === 'playwright-core' &&
    info.version === PW &&
    existsSync(join(path, 'index.js')) &&
    existsSync(join(path, 'cli.js'))
  );
}
/** Resolve only from the HumanTest installation or its private runtime cache.
 * Never import a dependency from the app being audited or run its config. */
export function runtimeDir() {
  if (!process.env.HUMANTEST_HOME) {
    const root = resolve(__dirname, /[/\\]scripts$/.test(__dirname) ? '../../..' : '../..');
    const meta = pkg(root);
    if (meta.name === 'humantest-local' && meta.version === VERSION && installed(root)) return engineDir(root);
  }
  return installed(cacheRoot()) ? engineDir(cacheRoot()) : undefined;
}

function npmCommand() {
  const paths = [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')];
  if (process.env.npm_execpath && /[/\\]npm-cli\.js$/i.test(process.env.npm_execpath))
    paths.unshift(process.env.npm_execpath);
  if (process.platform !== 'win32') return { exe: 'npm', pre: [] as string[] };
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (dir && /^(?:[a-z]:[/\\]|\\\\)/i.test(dir))
      paths.push(join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  }
  const npm = paths.find((p) => existsSync(p));
  if (!npm) throw new HumanTestError('npm-missing');
  return { exe: process.execPath, pre: [npm] };
}

async function launch(exe: string, args: string[], cwd: string, silent: boolean) {
  return new Promise<void>((ok, fail) => {
    const proc = spawn(exe, args, {
      windowsHide: true,
      shell: false,
      cwd,
      stdio: ['ignore', silent ? 'ignore' : 2, silent ? 'ignore' : 2],
    });
    proc.on('error', () => fail(new HumanTestError('setup-failed')));
    proc.on('close', (code) => (code === 0 ? ok() : fail(new HumanTestError('setup-failed'))));
  });
}

async function installRuntime(offline: boolean, silent: boolean) {
  const home = cacheHome(),
    target = cacheRoot();
  await mkdir(home, { recursive: true, mode: 0o700 });
  if (existsSync(target)) throw new HumanTestError('cache-incomplete');
  const stage = await mkdtemp(join(home, '.setup-'));
  const manifest = {
    name: 'humantest-runtime',
    version: VERSION,
    private: true,
    dependencies: { 'playwright-core': PW },
  };
  const lock = {
    ...manifest,
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': manifest,
      'node_modules/playwright-core': {
        version: PW,
        resolved: 'https://registry.npmjs.org/playwright-core/-/playwright-core-' + PW + '.tgz',
        integrity,
        license: 'Apache-2.0',
        bin: { 'playwright-core': 'cli.js' },
        engines: { node: '>=20' },
      },
    },
  };
  try {
    await writeFile(join(stage, 'package.json'), JSON.stringify(manifest) + '\n', { flag: 'wx' });
    await writeFile(join(stage, 'package-lock.json'), JSON.stringify(lock) + '\n', { flag: 'wx' });
    const { exe, pre } = npmCommand();
    await launch(
      exe,
      [
        ...pre,
        'ci',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--loglevel=error',
        ...(offline ? ['--offline'] : []),
      ],
      stage,
      silent,
    );
    if (!installed(stage)) throw new HumanTestError('setup-failed');
    try {
      await rename(stage, target);
    } catch {
      if (!installed(target)) throw new HumanTestError('cache-incomplete');
    }
  } finally {
    await rm(stage, { force: true, recursive: true }).catch(() => {});
  }
}
export async function openBrowser(): Promise<Browser> {
  if (!supportedNode()) throw new HumanTestError('node-version');
  const dir = runtimeDir();
  if (!dir) throw new HumanTestError('runtime-missing');
  try {
    const { chromium } = required(join(dir, 'index.js')) as typeof import('playwright');
    return await chromium.launch({ headless: true, timeout: 25_000 });
  } catch {
    throw new HumanTestError('browser-missing');
  }
}

export async function doctor(install = false, offline = false, silent = false) {
  if (!supportedNode()) throw new HumanTestError('node-version');
  if (install && !runtimeDir()) await installRuntime(offline, silent);
  const dir = runtimeDir();
  if (!dir) throw new HumanTestError('runtime-missing');
  let browser: Browser;
  try {
    browser = await openBrowser();
  } catch (e) {
    if (!install || offline) throw e;
    await launch(process.execPath, [join(dir, 'cli.js'), 'install', '--only-shell', 'chromium'], dir, silent);
    browser = await openBrowser();
  }
  try {
    const page = await browser.newPage();
    const session = await page.context().newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.setBlockedURLs', {
      urlPatterns: [{ urlPattern: 'http://127.0.0.1/*', block: false }],
      urls: ['http://*'],
    });
    if (!(await page.evaluate(() => 1 + 1 === 2))) throw new HumanTestError('browser-missing');
    return {
      ok: true,
      version: VERSION,
      node: process.versions.node,
      playwright: PW,
      chromium: browser.version(),
      runtime: dir === engineDir(cacheRoot()) ? 'cache' : 'source',
    };
  } finally {
    await browser.close();
  }
}
