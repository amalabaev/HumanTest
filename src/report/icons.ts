/** Original line art using currentColor. All labels are provided by the surrounding controls. */
import type { Gesture } from '../form/types';
import type { Severity } from '../core/types';

const paths = {
  click: 'M5 3 19 13l-6 1 4 6-3 2-4-7-4 4Zm10 3 2-3m1 6 4-1',
  type: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4h.3M10 9h.3M14 9h.3M18 9h.3M6 12h.3M10 12h.3M14 12h.3M18 12h.3M8 15h8',
  'enter-button':
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm13 4v5H7l3-3m-3 3 3 3',
  'enter-field': 'M3 4h5M5.5 4v16M3 20h5M21 6v7H10l3.5-3.5M10 13l3.5 3.5',
  pass: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM8 12l3 3 5-6',
  fail: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM9 9l6 6m0-6-6 6',
  skip: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM8 12h8',
  warning: 'M11 4a1.2 1.2 0 0 1 2 0l9 15a1.2 1.2 0 0 1-1 1.7H3A1.2 1.2 0 0 1 2 19ZM12 9v5m0 3v.1',
  unknown: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 1.7M12 17v.1',
  print: 'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6ZM17 11.5h1',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  down: 'M6 9l6 6 6-6',
  right: 'm9 5 7 7-7 7',
  observe: 'M2 12c6-10 14-10 20 0-6 10-14 10-20 0Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  clock: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM12 7v5l3 2',
  info: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM12 8v.1m0 3.4V16',
  probe: 'M16 10A6 6 0 1 1 4 10a6 6 0 0 1 12 0Zm-1.5 4.5L21 21M8 10l1.5 1.5 3-3',
  entry: 'M10 4h10v16H10M3 12h12m-5-5 5 5-5 5',
  source: 'M4 6c0-4 16-4 16 0s-16 4-16 0Zm0 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
} satisfies Record<
  | Gesture
  | Severity
  | 'print'
  | 'save'
  | 'down'
  | 'right'
  | 'observe'
  | 'clock'
  | 'info'
  | 'source'
  | 'probe'
  | 'entry',
  string
>;

export const symbols =
  '<svg class="symbols" aria-hidden="true" width="0" height="0"><defs>' +
  Object.entries(paths)
    .map(([name, path]) => '<path id="ht-' + name + '" d="' + path + '"/>')
    .join('') +
  '</defs></svg>';

export function icon(key: keyof typeof paths, size = 17): string {
  const safe = typeof key === 'string' && Object.hasOwn(paths, key) ? key : 'unknown';
  return (
    '<svg aria-hidden="true" class="ic" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24"><use href="#ht-' +
    safe +
    '"/></svg>'
  );
}

export const logo =
  '<svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36">' +
  '<rect width="36" height="36" rx="10" fill="#133e39"/>' +
  '<g stroke-linecap="round" stroke-width="3.2" fill="none">' +
  '<path d="M10 9v18M26 9v18" stroke="#e9fff7"/>' +
  '<path d="M10 21h4l7-7h5" stroke="#b5f294"/></g>' +
  '<circle cx="10" cy="21" r="2.9" fill="#b5f294"/><circle cx="26" cy="14" r="2.9" fill="#b5f294"/></svg>';
