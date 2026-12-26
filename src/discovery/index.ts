import { inspectFile } from './extract';
import { sourcePenalty, visitSources } from './files';
import { MAX_PROJECT_READS, type Channel, type Hint, type ProjectHints } from './types';

export type { Hint, ProjectHints } from './types';

const lexical = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
const depth = (file: string) => file.split('/').length;
const compare = (channel: Channel, a: Hint, b: Hint) =>
  b.score - a.score ||
  (channel === 'bases' ? depth(a.file) - depth(b.file) : 0) ||
  lexical(a.file, b.file) ||
  a.line - b.line ||
  lexical(a.value, b.value) ||
  lexical(a.kind, b.kind);

/** Keep memory proportional to the result limit, including sources with thousands of distinct calls. */
function ranked(channel: Channel, limit: number, incomplete: () => void) {
  const rows: Hint[] = [];
  const byValue = new Map<string, Hint>();
  return {
    rows,
    add(candidate: Hint) {
      const existing = byValue.get(candidate.value);
      if (existing) {
        if (compare(channel, candidate, existing) >= 0) return;
        rows.splice(rows.indexOf(existing), 1);
      } else if (rows.length === limit) {
        incomplete();
        if (compare(channel, candidate, rows[limit - 1]) >= 0) return;
        byValue.delete(rows.pop()!.value);
      }
      let low = 0,
        high = rows.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (compare(channel, rows[mid], candidate) < 0) low = mid + 1;
        else high = mid;
      }
      rows.splice(low, 0, candidate);
      byValue.set(candidate.value, candidate);
    },
  };
}

/**
 * Purely static project evidence, ranked by directness. Hints are candidates,
 * not an allow list: the runner must validate origin and correlate the current
 * form, request and resource before considering an independent read.
 */
export async function discoverProject(root: string): Promise<ProjectHints> {
  let scanned = 0,
    truncated = false;
  const incomplete = () => {
    truncated = true;
  };
  const sources = {
    bases: ranked('bases', 16, incomplete),
    pages: ranked('pages', 64, incomplete),
    reads: ranked('reads', MAX_PROJECT_READS, incomplete),
  };
  const specs = new Set<string>();
  await visitSources(
    root,
    (file, text) => {
      scanned++;
      const penalty = sourcePenalty(file);
      inspectFile(file, text, {
        add(channel, value, line, score, kind) {
          sources[channel].add({ value, file, line, score: Math.max(0, score - penalty), kind });
        },
        spec: () => specs.add(file),
        incomplete,
      });
    },
    incomplete,
  );
  if (specs.size > 96) incomplete();
  return {
    bases: sources.bases.rows,
    pages: sources.pages.rows,
    reads: sources.reads.rows,
    specs: [...specs].sort((a, b) => sourcePenalty(a) - sourcePenalty(b) || lexical(a, b)).slice(0, 96),
    scanned,
    truncated,
  };
}
