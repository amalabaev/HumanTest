import type { Language } from '../core/types';
import type { ReviewResult } from './types';
import { makeReviewView, type ReviewView } from './view';

type Row = ReviewView['groups'][number];
type Entry = Row['details'][number];
type Observation = Entry['after'];

const join = (parts: string[]) => parts.filter(Boolean).join(' · ');

/** Wrap at fact boundaries so a field category stays attached to its finding. */
function linesFor(label: string, a: Observation, indent: string) {
  const parts = [label, a.title, ...a.facts, ...a.alerts];
  const lines: string[] = [];
  let current = '';
  for (const part of parts) {
    const line = join([current, part]);
    if (current && line.length + indent.length > 100) {
      lines.push(indent + current);
      current = part;
    } else current = line;
  }
  return [...lines, indent + current];
}

export function renderReviewText(result: ReviewResult, lang: Language, client: 'cli' | 'mcp' = 'cli'): string {
  const v = makeReviewView(result, lang, client);
  const lines = [join(['HumanTest', v.mode, v.heading])];
  if (v.summary) lines.push('  ' + v.summary);
  for (const row of v.metrics) {
    const ratio = row.verified + '/' + row.requested + ' ' + row.label;
    lines.push('  ' + join([row.name, ratio, ...row.stats]));
  }
  if (v.warning) lines.push('', '  ' + v.warning);
  if (v.notes.length) lines.push('', ...v.notes.map((note) => '  - ' + note));
  const compact = client === 'mcp';
  const groups = compact ? [...v.groups].sort((a, b) => b.rank - a.rank) : v.groups;
  for (const row of groups) {
    const totals = [
      v.compare ? v.beforeName + ' ' + row.before.ratio : '',
      (v.compare ? v.afterName + ' ' : '') + row.after.ratio,
    ];
    lines.push('', join([row.name, ...totals, row.label]));
    if (compact && row.rank === 0) continue;
    for (const entry of row.details) {
      const label = join([entry.label, entry.change === row.label ? '' : entry.change]);
      if (v.compare && JSON.stringify(entry.before) !== JSON.stringify(entry.after)) {
        lines.push(
          '  ' + label,
          ...linesFor(v.beforeName, entry.before, '    '),
          ...linesFor(v.afterName, entry.after, '    '),
        );
      } else {
        lines.push(...linesFor(label, entry.after, '  '));
      }
      if (entry.limits.length) lines.push('    ' + join(entry.limits));
    }
  }
  // Some clients expose only text. Retain the actual affected gestures and
  // categories, while bounding the text copy of large structured results.
  let size = 0;
  const cut = compact ? lines.findIndex((line) => (size += line.length + 1) > 4100) : -1;
  if (cut !== -1) {
    lines.length = cut;
    lines.push(
      v.t('Détails supplémentaires dans le résultat structuré.', 'Further details in the structured result.'),
    );
  }
  return [...lines, '', ...v.limits].join('\n');
}
