import { randomBytes } from 'node:crypto';
import { setTimeout as rest } from 'node:timers/promises';
import type { Browser, BrowserContext, Page } from 'playwright';
import { HumanTestError } from '../core/rules';
import type { Entry, RunOptions } from '../core/types';
import { discoverForm } from '../form';
import type { FormResult } from '../form/types';
import { Guard } from './guard';
import { Journal } from './journal';
import { findOpener, openEntry, learnList } from './navigation';

export function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new HumanTestError('cancelled');
}

async function openPage(
  page: Page,
  options: RunOptions,
  guard: Guard,
  token: string,
): Promise<{ discovery: FormResult; entry?: Entry }> {
  const { target, actionMs } = options;
  const start = Date.now(),
    timeout = start + actionMs;
  const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: actionMs });
  if (!response?.ok() || guard.scope.resolve(page.url())?.origin !== guard.scope.page)
    throw new HumanTestError('navigation');
  const names = { token, form: options.form, submit: options.submit, index: options.index };
  let discovery: FormResult;
  let entry: Entry | undefined;
  await rest(90);
  do {
    checkAbort(options.signal);
    discovery = await discoverForm(page, names);
    if (discovery.ok) break;
    if (
      discovery.reason === 'no-form' &&
      !entry &&
      !options.form &&
      !options.index &&
      !options.submit &&
      Date.now() - start > 180 &&
      timeout - Date.now() > 240
    ) {
      const opener = await findOpener(page, guard.scope);
      if (opener === 'ambiguous') return { discovery: { ok: false, reason: 'multiple-forms' } };
      if (opener) {
        entry = opener.kind;
        if (!(await openEntry(page, guard.scope, opener, Math.max(100, timeout - Date.now()))))
          throw new HumanTestError('navigation');
      }
    }
    if (
      !['no-form', 'required-input', 'unsupported-control', 'ambiguous-submit', 'changed-form'].includes(
        discovery.reason,
      )
    )
      break;
    await rest(130);
  } while (Date.now() < timeout);
  return { discovery, entry };
}

export async function prepare(options: RunOptions, context: BrowserContext, guard: Guard, journal: Journal) {
  context.setDefaultTimeout(options.actionMs);
  const page = await context.newPage();
  await guard.install(context, page);
  await journal.install(page);
  const token = randomBytes(6).toString('hex');
  const { discovery, entry } = await openPage(page, options, guard, token);
  if (discovery.ok && !discovery.plan.editing && (await guard.validButton(discovery.plan.button))) {
    await journal.drain();
    await learnList(page, journal, guard, options).catch(() => {});
  }
  return { page, discovery, token, entry };
}
export async function newContext(browser: Browser) {
  return browser.newContext({
    serviceWorkers: 'block',
    acceptDownloads: false,
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    permissions: [],
  });
}
