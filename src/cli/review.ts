import { lstat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { HumanTestError } from '../core/rules';
import { directoryVolume, readChecked } from '../discovery/files';
import { auditEvidence, compareEvidence } from '../review/analyze';
import {
  MAX_EVIDENCE_BYTES,
  MAX_REPORT_BYTES,
  parseEvidence,
  parseJson,
  projectReport,
  ReviewInputError,
  type EvidenceReport,
} from '../review/codec';
import { renderReviewHtml, renderReviewText } from '../review/render';
import type { CLIArgs } from './args';
import { newFile, newFolder } from './output';

function localPath(value: string, error: string) {
  // A report path must never be interpreted as a URL, network share or NTFS stream.
  if (
    /^[\\/]{2}|^[a-z][\w+.-]*:\/\/|[\x00-\x1f]/i.test(value) ||
    (process.platform === 'win32' && value.replace(/^[a-z]:[\\/]/i, '').includes(':'))
  )
    throw new HumanTestError(error);
  const resolved = resolve(value);
  if (/^[\\/]{2}/.test(resolved)) throw new HumanTestError(error);
  return resolved;
}

function jsonPath(value: string, error: string) {
  if (/\.private\.json$/i.test(basename(value))) throw new ReviewInputError('private-data');
  if (!/\.json$/i.test(value)) throw new HumanTestError(error);
}

/** Read a single regular file. Never scan the directory for other reports or checkpoints. */
async function readInput(path: string) {
  try {
    const entry = localPath(path, 'review-file');
    const stat = await lstat(entry, { bigint: true });
    const file = stat.isDirectory() ? join(entry, 'report.json') : entry;
    jsonPath(file, 'review-file');
    const parent = dirname(file);
    const folder = parent === entry ? stat : await lstat(parent, { bigint: true });
    const info = file === entry ? stat : await lstat(file, { bigint: true });
    if (!folder.isDirectory() || !info.isFile()) throw new HumanTestError('review-file');
    if (info.size > MAX_REPORT_BYTES) throw new ReviewInputError('too-large');
    const volume =
      process.platform === 'win32' && info.dev === 0n ? await directoryVolume(parent, folder) : undefined;
    // Preserve any BOM for parseJson. It also rejects invalid UTF-8 replacement characters.
    const source = await readChecked(file, info, new TextDecoder('utf8', { ignoreBOM: true }), volume);
    if (source === undefined) throw new ReviewInputError('invalid-json');
    return { source, size: Number(info.size) };
  } catch (error) {
    if (error instanceof ReviewInputError) throw error;
    throw new HumanTestError('review-file');
  }
}

export async function readEvidence(path: string): Promise<EvidenceReport> {
  const { source, size } = await readInput(path);
  const parsed = parseJson(source);
  if (parsed && typeof parsed === 'object' && 'schema' in parsed && parsed.schema === 'humantest/evidence-v1') {
    if (size > MAX_EVIDENCE_BYTES) throw new ReviewInputError('too-large');
    return parseEvidence(parsed);
  }
  return projectReport(parsed);
}

interface ReviewOutput {
  exitCode: 0 | 1 | 2;
  output?: unknown;
  file?: string;
}

/** These local operations do not resolve a target, start Chromium or contact a service. */
export async function review({ value, command, v, lang }: CLIArgs): Promise<ReviewOutput> {
  const after = await readEvidence(value!);
  const out = v.out && localPath(v.out, 'output-failed');
  if (command === 'export') {
    const payload = JSON.stringify(after);
    // The line terminator is part of the file that the remote service receives.
    const bytes = Buffer.byteLength(payload) + 1;
    if (bytes > MAX_EVIDENCE_BYTES) throw new ReviewInputError('too-large');
    if (!out) return { exitCode: 0, output: payload };
    jsonPath(out, 'review-destination');
    const file = await newFile(out, payload + '\n');
    return { exitCode: 0, file, output: v.json ? { ok: true, schema: after.schema, bytes } : undefined };
  }
  const result =
    command === 'compare'
      ? compareEvidence(await readEvidence(v.from!), after, { sameScenario: v['same-scenario'] === true })
      : auditEvidence(after);
  const output = v.json ? result : renderReviewText(result, lang);
  if (!out) return { exitCode: result.exitCode, output };
  const html = renderReviewHtml(result, lang);
  const folder = await newFolder(out);
  await newFile(join(folder, 'review.json'), JSON.stringify(result, null, 2) + '\n');
  const file = await newFile(join(folder, 'review.html'), html);
  return { exitCode: result.exitCode, output, file };
}
