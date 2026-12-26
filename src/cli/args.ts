import { parseArgs } from 'node:util';
import { GESTURES } from '../core/types';
import type { Language, RunOptions } from '../core/types';
import type { Gesture } from '../form/types';
import { HumanTestError } from '../core/rules';
import { demoIds, type DemoId } from '../../demo/apps';

const str = { type: 'string' } as const,
  flag = { type: 'boolean' } as const;
const options = {
  help: { ...flag, short: 'h' },
  version: { ...flag, short: 'v' },
  json: flag,
  lang: str,
  quiet: { ...flag, short: 'q' },
  'test-data': flag,
  all: flag,
  'no-save': flag,
  proof: flag,
  offline: flag,
  'full-window': flag,
  quick: flag,
  checkpoint: flag,
  from: str,
  'same-scenario': flag,
  sqlite: flag,
  summary: flag,
  out: { ...str, short: 'o' },
  project: str,
  base: str,
  'api-origin': str,
  'test-index': str,
  form: str,
  'form-index': str,
  submit: str,
  gesture: str,
  gestures: str,
  repeats: str,
  'wait-ms': str,
  'settle-ms': str,
  'action-ms': str,
} as const;
const auditFlags = ['repeats', 'gestures', 'wait-ms', 'settle-ms', 'action-ms', 'full-window', 'quick'];
const controlFlags = ['project', 'base', 'api-origin', 'form', 'form-index', 'submit', 'test-index', 'sqlite'];
const outputFlags = ['out', 'no-save'];
const commands: Record<string, string[]> = {
  help: [],
  version: [],
  doctor: [],
  setup: ['offline'],
  inspect: [],
  spec: [],
  variant: ['out', 'test-index', 'gesture'],
  plan: [...controlFlags, 'action-ms', 'gestures'],
  check: [...controlFlags, ...auditFlags, ...outputFlags, 'test-data', 'proof', 'checkpoint', 'summary'],
  recheck: [...controlFlags, ...outputFlags, 'from', 'action-ms', 'wait-ms', 'settle-ms', 'summary'],
  export: ['out'],
  audit: ['out'],
  compare: ['from', 'same-scenario', 'out'],
  demo: [...auditFlags, ...outputFlags, 'all'],
  serve: [],
};
const bad = () => {
  throw new HumanTestError('args');
};
export function language(preferred?: string): Language {
  if (preferred === 'fr' || preferred === 'en') return preferred;
  if (preferred) throw new HumanTestError('lang');
  return Intl.DateTimeFormat().resolvedOptions().locale.startsWith('fr') ? 'fr' : 'en';
}
export function numberOption(value: string | undefined, min = 1, max = 60_000) {
  if (value === undefined) return undefined;
  if (!/^\d{1,6}$/.test(value) || Number(value) < min || Number(value) > max)
    throw new HumanTestError('limits');
  return Number(value);
}
export function parse(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, strict: true, allowPositionals: true, tokens: true });
  } catch {
    throw new HumanTestError('args');
  }
  const keys = new Set<string>();
  for (const token of parsed.tokens)
    if (token.kind === 'option') {
      if (keys.has(token.name)) bad();
      keys.add(token.name);
      if (token.value !== undefined && (!token.value.trim() || token.value.startsWith('--'))) bad();
    }
  const { values: v, positionals } = parsed;
  const lang = language(v.lang),
    command = v.help ? 'help' : v.version ? 'version' : positionals[0] || 'help';
  const value = positionals[1];
  if (!Object.hasOwn(commands, command)) bad();
  if (!['help', 'version'].includes(command)) {
    if (positionals.length > 2 || (value && ['setup', 'doctor'].includes(command))) bad();
    if (!value && ['variant', 'spec', 'export', 'audit', 'compare'].includes(command)) bad();
    for (const name of keys) if (!['json', 'quiet', 'lang', ...commands[command]].includes(name)) bad();
  }
  if (
    (v['no-save'] && (v.out || v.proof || v.checkpoint)) ||
    (v.form && v['form-index']) ||
    (v.quick && v['full-window'])
  )
    bad();
  if (command === 'recheck' && !v.from) throw new HumanTestError('bad-checkpoint');
  if (command === 'compare' && !v.from) throw new HumanTestError('compare-from');
  if (command === 'check' && !v['test-data']) throw new HumanTestError('test-data');
  if (
    command === 'variant' &&
    (!v.gesture || v.gesture === 'click' || !GESTURES.includes(v.gesture as Gesture) || !v.out)
  )
    throw new HumanTestError('variant');
  const ids: DemoId[] = [];
  if (command === 'demo' || command === 'serve') {
    if (v.all && value) bad();
    if (v.all) ids.push(...demoIds);
    else if (!(command === 'demo' && value === 'restart')) {
      const id = (value || 'doublon') as DemoId;
      if (!demoIds.includes(id)) throw new HumanTestError('demo-id');
      ids.push(id);
    }
  }
  const gestures = v.gestures?.split(',') as Gesture[] | undefined;
  if (gestures && (!gestures.every((g) => GESTURES.includes(g)) || new Set(gestures).size !== gestures.length))
    throw new HumanTestError('gestures');
  if (gestures && gestures[0] !== 'click') {
    if (gestures.includes('click')) gestures.splice(gestures.indexOf('click'), 1);
    gestures.unshift('click');
  }
  const settings: Partial<Omit<RunOptions, 'target'>> = {
    gestures,
    repetitions: numberOption(v.repeats, 1, 6),
    observationMs: numberOption(v['wait-ms']),
    settleMs: numberOption(v['settle-ms']),
    actionMs: numberOption(v['action-ms']),
    apiOrigin: v['api-origin'],
    form: v.form,
    index: numberOption(v['form-index'], 1, 100),
    submit: v.submit,
    fullWindow: !v.quick,
  };
  if (command === 'demo' && value === 'restart') {
    settings.gestures ??= ['click', 'enter-field'];
    settings.repetitions ??= 1;
  }
  if (v.summary) v.json = true;
  return {
    command,
    value,
    v,
    ids,
    lang,
    settings,
    selection: { base: v.base, project: v.project, testIndex: numberOption(v['test-index'], 0, 255) },
  };
}
export type CLIArgs = ReturnType<typeof parse>;
