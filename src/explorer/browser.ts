import type { Language } from '../core/types';
import { french, english } from '../report/labels';
import { auditEvidence, compareEvidence } from '../review/analyze';
import {
  MAX_EVIDENCE_BYTES,
  parseEvidence,
  parseJson,
  ReviewInputError,
  type EvidenceReport,
} from '../review/codec';
import type { ReviewResult } from '../review/types';
import { el, icon, sampleFile, samples, type Sample } from './dom';
import { renderResults } from './results';

const query = new URLSearchParams(location.search);
const preferred = query.get('lang');
let lang: Language =
  preferred === 'en' || preferred === 'fr' ? preferred : /^fr\b/i.test(navigator.language) ? 'fr' : 'en';
let t = lang === 'fr' ? french : english;
const id = (key: string) => document.getElementById(key)!;
const output = id('output');
const notice = id('problem');
const updates = id('updates');
const open = id('open');
const consent = id('same') as HTMLInputElement;
const cases = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-case]'));
const bilingual = Array.from(document.querySelectorAll<HTMLElement>('[data-fr]'), (node) => ({
  node,
  en: node.textContent!,
  fr: node.dataset.fr!,
}));
let active: Sample | 'local' = 'fix';
let exampleRequest: AbortController | undefined;
let result: ReviewResult | undefined;
let exampleFailed = false;

/** A raw report, checkpoint or arbitrary JSON document is never an attachment here. */
async function readExport(file: Blob) {
  if (file.size > MAX_EVIDENCE_BYTES) throw new ReviewInputError('too-large');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  return parseEvidence(parseJson(text, MAX_EVIDENCE_BYTES));
}

function slot(position: 'before' | 'after') {
  const field = el('input', 'sr');
  field.type = 'file';
  field.accept = '.json,application/json';
  field.autocomplete = 'off';
  field.id = position;
  const caption = el('strong', '');
  const selected = el('span', 'filename');
  const target = el('label', 'drop', field, icon('doc'), el('span', 'slot-label', caption, selected));
  const clear = el('button', 'clear', icon('close'));
  clear.type = 'button';
  const problem = el('p', 'file-error');
  problem.id = position + '-error';
  problem.setAttribute('role', 'alert');
  field.setAttribute('aria-describedby', problem.id);
  const container = el('div', 'slot', target, clear, problem);
  id('slots').append(container);
  let revision = 0;
  let failure: 'private' | 'size' | 'number' | 'invalid' | undefined;
  let data: EvidenceReport | undefined;
  let filename = '';
  let busy = false;

  function reset() {
    revision++;
    field.value = '';
    data = undefined;
    failure = undefined;
    filename = '';
    busy = false;
    consent.checked = false;
    container.classList.remove('over');
  }

  async function select(files: FileList | null) {
    if (!files || !files.length) return;
    const count = files.length;
    const file = files[0];
    reset();
    const current = revision;
    if (count !== 1) failure = 'number';
    else if (/\.private\.json$/i.test(file.name)) failure = 'private';
    else {
      busy = true;
      reviewFiles();
      try {
        const parsed = await readExport(file);
        if (current !== revision) return;
        data = parsed;
        // The filename stays in the picker only, never in the verdict, URL or download.
        filename = file.name.replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
      } catch (err) {
        if (current !== revision) return;
        const code = err instanceof ReviewInputError ? err.code : undefined;
        failure = code === 'too-large' ? 'size' : code === 'private-data' ? 'private' : 'invalid';
      }
      busy = false;
    }
    reviewFiles();
  }

  function display() {
    const label = position === 'before' ? t('Avant', 'Before') : t('Après', 'After');
    caption.textContent = label;
    // Keep the date, run number or extension visible on small screens.
    const chars = Array.from(filename);
    const short = chars.length > 44 ? chars.slice(0, 18).join('') + '…' + chars.slice(-22).join('') : filename;
    selected.title = short === filename ? '' : filename;
    selected.textContent = busy
      ? t('Lecture…', 'Reading…')
      : short || t('Choisir ou déposer un fichier JSON', 'Choose or drop a JSON file');
    clear.hidden = !busy && !data && !failure;
    clear.setAttribute('aria-label', t('Retirer le fichier', 'Remove file') + ' · ' + label);
    field.setAttribute('aria-invalid', String(!!failure));
    container.classList.toggle('selected', !!data);
    container.classList.toggle('invalid', !!failure);
    problem.hidden = !failure;
    problem.textContent = !failure
      ? ''
      : {
          private: t(
            'Ce fichier contient des repères privés. Utilise un export.',
            'This file contains private markers. Use an export.',
          ),
          size: t('Ce fichier dépasse 512 Kio.', 'File exceeds 512 KiB.'),
          number: t('Choisis un seul fichier par emplacement.', 'Choose one file per slot.'),
          invalid: t(
            'Export non reconnu. Utilise la commande export de HumanTest.',
            'Unrecognized export. Use the HumanTest export command.',
          ),
        }[failure];
  }
  field.addEventListener('change', () => void select(field.files));
  clear.addEventListener('click', () => {
    reset();
    reviewFiles();
    field.focus();
  });
  target.addEventListener('dragover', (event) => {
    event.preventDefault();
    container.classList.add('over');
  });
  target.addEventListener('dragleave', () => container.classList.remove('over'));
  target.addEventListener('drop', (event) => {
    event.preventDefault();
    container.classList.remove('over');
    if (event.dataTransfer) void select(event.dataTransfer.files);
  });
  return {
    reset,
    display,
    get data() {
      return data;
    },
    get blocked() {
      return busy || !!failure;
    },
  };
}

const before = slot('before');
const after = slot('after');

function render() {
  const local = active === 'local';
  open.setAttribute('aria-expanded', String(local));
  open.querySelector('use')!.setAttribute('href', local ? '#i-close' : '#i-folder');
  open.querySelector('span')!.textContent = local
    ? t('Fermer mes exports', 'Close my exports')
    : t('Ouvrir mes exports', 'Open my exports');
  id('files').hidden = !local;
  for (const button of cases) button.setAttribute('aria-pressed', String(active === button.dataset.case));
  before.display();
  after.display();
  id('consent').hidden = !before.data || !after.data;
  notice.hidden = !exampleFailed;
  notice.textContent = exampleFailed
    ? t(
        'Exemple indisponible. Réessaie ou ouvre tes propres exports.',
        'Sample unavailable. Try again or open your own exports.',
      )
    : '';
  output.setAttribute('aria-busy', String(!!exampleRequest));
  updates.textContent = '';
  output.replaceChildren();
  if (result) {
    const { output: content, title } = renderResults(result, lang, active === 'local' ? undefined : active);
    output.append(content);
    updates.textContent = title;
  } else if (exampleRequest) {
    const text = t('Lecture de l’exemple…', 'Reading the sample…');
    output.append(el('p', 'loading', text));
    updates.textContent = text;
  }
}

function reviewFiles() {
  if (active !== 'local') return;
  const single = before.data || after.data;
  if (before.blocked || after.blocked || !single) result = undefined;
  else if (before.data && after.data)
    result = compareEvidence(before.data, after.data, { sameScenario: consent.checked });
  else result = auditEvidence(single);
  render();
}

function updateLink() {
  const params = new URLSearchParams({ lang });
  if (active !== 'local') params.set('example', active);
  try {
    history.replaceState(null, '', location.pathname + '?' + params);
  } catch {
    // A restricted embed may reject URL updates. Keep the review usable.
  }
}

function language() {
  t = lang === 'fr' ? french : english;
  document.documentElement.lang = lang;
  document.title = 'HumanTest · ' + t('Comparateur de rapports', 'Report comparison');
  for (const item of bilingual) item.node.textContent = item[lang];
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')) {
    if (['/', '/guide', '/demo', '/privacy', '/terms'].includes(link.pathname))
      link.setAttribute('href', link.pathname + '?lang=' + lang);
  }
  const switcher = id('language');
  switcher.lang = t('en', 'fr');
  switcher.textContent = switcher.lang.toUpperCase();
  switcher.setAttribute('aria-label', t('View in English', 'Afficher en français'));
}

async function example(name: Sample) {
  exampleRequest?.abort();
  const request = new AbortController();
  exampleRequest = request;
  active = name;
  before.reset();
  after.reset();
  result = undefined;
  exampleFailed = false;
  render();
  try {
    const data = await Promise.all(
      samples[name].map(async (file) => {
        const response = await fetch(sampleFile(file), {
          mode: 'same-origin',
          redirect: 'error',
          signal: request.signal,
        });
        if (!response.ok) throw new Error('sample');
        return readExport(await response.blob());
      }),
    );
    if (request !== exampleRequest) return;
    result =
      data.length === 2 ? compareEvidence(data[0], data[1], { sameScenario: true }) : auditEvidence(data[0]);
  } catch {
    if (request !== exampleRequest) return;
    exampleFailed = true;
  }
  exampleRequest = undefined;
  render();
}

for (const button of cases) {
  button.addEventListener('click', () => {
    void example(button.dataset.case as Sample);
    updateLink();
  });
}

open.addEventListener('click', () => {
  if (active === 'local') {
    void example('fix');
  } else {
    exampleRequest?.abort();
    exampleRequest = undefined;
    result = undefined;
    active = 'local';
    exampleFailed = false;
    render();
    id('before').focus();
  }
  updateLink();
});
consent.addEventListener('change', reviewFiles);
id('language').addEventListener('click', () => {
  const expanded = Array.from(
    output.querySelectorAll<HTMLDetailsElement>('details[open]'),
    (d) => d.dataset.gesture,
  );
  lang = lang === 'fr' ? 'en' : 'fr';
  language();
  updateLink();
  render();
  for (const d of output.querySelectorAll<HTMLDetailsElement>('details'))
    d.open = expanded.includes(d.dataset.gesture);
});
// Dropping outside a target should not navigate away to a local file.
for (const event of ['dragover', 'drop']) window.addEventListener(event, (e) => e.preventDefault());
window.addEventListener('pagehide', () => {
  if (active !== 'local') return;
  before.reset();
  after.reset();
  reviewFiles();
});

language();
const initial = query.get('example');
void example(initial === 'error' || initial === 'reduced' ? initial : 'fix');
