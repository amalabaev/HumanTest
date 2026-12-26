import type { AuditReport } from '../core/types';
import { MAX_EVIDENCE_BYTES, projectReport, ReviewInputError } from '../review/codec';
import { icon } from './icons';
import type { Translate } from './labels';

/** The file must match CLI export byte for byte, including its final LF. Keep
 * the projection in inert text, never in executable source or a request URL. */
export function exportAction(t: Translate, report: AuditReport): string {
  if (report.runs.length !== 1) return '';
  let payload: string;
  try {
    payload = JSON.stringify(projectReport(report)) + '\n';
  } catch (error) {
    if (error instanceof ReviewInputError) return '';
    throw error;
  }
  if (Buffer.byteLength(payload) > MAX_EVIDENCE_BYTES) return '';
  const text = payload.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  return `<button type="button" id="export-initial" hidden
        title="${t('Télécharger les résultats pour le comparateur, sans envoi de données.', 'Download results for comparison. No data is sent.')}"
        data-requested="${t('Téléchargement du bilan initial demandé.', 'Initial report download requested.')}">
        ${icon('save', 16)}<span>${t('Exporter le bilan initial (JSON)', 'Export initial report (JSON)')}</span>
      </button>
      <template id="initial-evidence">${text}</template>`;
}

/** Fixed source under the report CSP. Create the local file only on request. */
export const exportScript = `
document.addEventListener('DOMContentLoaded',function(){
  const button=document.getElementById('export-initial');
  const data=document.getElementById('initial-evidence')?.content;
  if(!button||!data||!window.Blob||!URL.createObjectURL||!('download' in document.createElement('a')))return;
  button.addEventListener('click',function(){
    const link=document.createElement('a');
    link.download='humantest-initial.evidence.json';
    const url=URL.createObjectURL(new Blob([data.textContent],{type:'application/json'}));
    link.href=url;
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    link.click();
    document.getElementById('live').textContent=button.dataset.requested;
  });
  button.hidden=false;
});
`;
