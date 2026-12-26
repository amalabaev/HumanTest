import { lstat, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { discoverProject } from '../discovery';
import type { ProjectHints } from '../discovery';
import { inspectSpec } from '../spec';
import { HumanTestError, validTarget } from '../core/rules';
import { discoverTestDatabase } from '../discovery/database';

export interface Selection {
  project?: string;
  base?: string;
  testIndex?: number;
}
export interface Resolved {
  target: string;
  projectReads: string[];
}
/** A URL or test file cannot grant filesystem scope by itself. */
export async function databaseFor(value: string, selection: Selection) {
  if (selection.project) return discoverTestDatabase(selection.project);
  if (!/^[a-z][a-z+.-]+:/i.test(value) && (await lstat(resolve(value)).catch(() => null))?.isDirectory()) {
    return discoverTestDatabase(value);
  }
  throw new HumanTestError('sqlite-project');
}
export async function project(path: string) {
  if (!(await lstat(resolve(path)).catch(() => null))?.isDirectory()) throw new HumanTestError('project');
  return discoverProject(resolve(path));
}
export async function readSpec(file: string) {
  if (!/\.[cm]?[tj]sx?$/i.test(file) || !(await lstat(file).catch(() => null))?.isFile())
    throw new HumanTestError('spec');
  const handle = await open(file, 'r');
  try {
    const limit = 512 * 1024;
    if ((await handle.stat()).size > limit) throw new HumanTestError('source-too-large');
    const buffer = Buffer.alloc(limit + 1);
    let pos = 0;
    while (pos < buffer.length) {
      const n = await handle.read(buffer, pos, buffer.length - pos, null);
      if (!n.bytesRead) break;
      pos += n.bytesRead;
    }
    if (pos > limit) throw new HumanTestError('source-too-large');
    return buffer.toString('utf8', 0, pos);
  } finally {
    await handle.close();
  }
}
function baseOrigin(base: string | undefined, hints?: ProjectHints) {
  if (base) {
    const url = validTarget(base);
    if (url.pathname !== '/' || url.search || url.hash) throw new HumanTestError('base');
    return url.origin;
  }
  const bases = hints?.bases.filter((b) => b.score >= 75) ?? [];
  if (bases.length !== 1) throw new HumanTestError(bases.length ? 'ambiguous-origin' : 'no-origin');
  return validTarget(bases[0].value).origin;
}
function relatedReads(page: URL, hints?: ProjectHints) {
  if (!hints || hints.bases.some((h) => h.score >= 75 && h.value !== page.origin)) return [];
  return hints.reads.filter((r) => r.score >= 88).map((r) => r.value);
}
function choice(page: URL, hints?: ProjectHints): Resolved {
  return { target: page.href, projectReads: relatedReads(page, hints) };
}
/** Only auto-select one unambiguous application and route. A hint is never a port scan. */
export function selectProject(hints: ProjectHints, base?: string): Resolved {
  const origin = baseOrigin(base, hints);
  if (hints.truncated) throw new HumanTestError('incomplete-scan');
  if (hints.bases.some((h) => h.score >= 75 && h.value !== origin))
    throw new HumanTestError('ambiguous-origin');
  const routes = hints.pages.filter((h) => h.score >= 75 && h.value !== '/');
  if (routes.length > 1) throw new HumanTestError('ambiguous-page');
  const page = validTarget(new URL(routes[0]?.value || '/', origin).href);
  if (page.origin !== origin) throw new HumanTestError('ambiguous-origin');
  return choice(page, hints);
}
export async function resolveInput(value: string, selection: Selection): Promise<Resolved> {
  if (/^[a-z][a-z+.-]+:/i.test(value)) {
    if (selection.base || selection.testIndex !== undefined) throw new HumanTestError('args');
    const page = validTarget(value);
    return choice(page, selection.project ? await project(selection.project) : undefined);
  }
  const stat = await lstat(resolve(value)).catch(() => null);
  if (stat?.isDirectory()) {
    if (selection.project || selection.testIndex !== undefined) throw new HumanTestError('args');
    return selectProject(await project(value), selection.base);
  }
  if (!stat?.isFile()) throw new HumanTestError('project');
  const seeds = inspectSpec(await readSpec(value));
  const safe = seeds.filter((s) => s.variants.length > 0 && !s.reason && s.url);
  const chosen =
    selection.testIndex === undefined
      ? safe.length === 1
        ? safe[0]
        : null
      : safe.find((s) => s.index === selection.testIndex);
  if (!chosen?.url) throw new HumanTestError(safe.length > 1 ? 'ambiguous-spec' : 'no-scenario');
  if (/^https?:\/\//i.test(chosen.url)) {
    const page = validTarget(chosen.url);
    if (selection.base && page.origin !== baseOrigin(selection.base))
      throw new HumanTestError('ambiguous-origin');
    return choice(page, selection.project ? await project(selection.project) : undefined);
  }
  const hints = selection.project || !selection.base ? await project(selection.project || '.') : undefined;
  const origin = baseOrigin(selection.base, hints);
  const page = validTarget(new URL(chosen.url, origin).href);
  if (page.origin !== origin) throw new HumanTestError('ambiguous-origin');
  return choice(page, hints);
}
