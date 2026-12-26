/** Only fixed attributes and text nodes. Never interpret report content as markup. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...content: (string | Node)[]
) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...content);
  return node;
}

export function icon(name: string) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'i');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

export const samples = {
  fix: ['library-before', 'library-after'],
  reduced: ['library-before', 'library-reduced'],
  error: ['directory-500'],
} as const;

export type Sample = keyof typeof samples;
export const sampleFile = (name: string) => '/examples/' + name + '.json';
