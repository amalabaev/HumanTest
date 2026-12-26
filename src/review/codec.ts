import type { AuditReport, Run, Trial } from '../core/types';
import { fromEvidence, fromReport } from './validation';
import { MAX_EVIDENCE_BYTES, ReviewInputError } from './validation-json';

export { MAX_EVIDENCE_BYTES, MAX_REPORT_BYTES, parseJson, ReviewInputError } from './validation-json';
export { evidenceJsonSchema } from './validation';

export type EvidenceTrial = Omit<Trial, 'elapsedMs' | 'firstSeenMs' | 'observedMs' | 'detail'>;
export interface EvidenceReport {
  schema: 'humantest/evidence-v1';
  settings: AuditReport['settings'];
  status: Run['status'];
  trials: EvidenceTrial[];
  followUp?: Pick<NonNullable<Run['followUp']>, 'attempts' | 'status' | 'results'>;
}

function decode(input: unknown, local: boolean): EvidenceReport {
  try {
    const report = local ? fromReport(input) : fromEvidence(input);
    // All surviving labels are ASCII constants or validated field ordinals.
    if (JSON.stringify(report).length > MAX_EVIDENCE_BYTES) throw new ReviewInputError('too-large');
    return report;
  } catch (error) {
    if (error instanceof ReviewInputError) throw error;
    throw new ReviewInputError(local ? 'invalid-report' : 'invalid-evidence');
  }
}

/** Local conversion only. Never accept a full report on the remote service. */
export function projectReport(input: unknown): EvidenceReport {
  return decode(input, true);
}

/** Independently check a shared file. Do not trust its declared schema or status. */
export function parseEvidence(input: unknown): EvidenceReport {
  return decode(input, false);
}
