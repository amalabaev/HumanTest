'use strict';

const { base, page, submit, sendItem, initialRead, saveTwice } = require('./fixture.cjs');

function pagination(name) {
  return {
    write: saveTwice,
    read({ rows, send }) {
      const first = rows.slice(0, 1);
      switch (name) {
        case 'x-total-pages':
          return send(first, { 'x-total-pages': String(rows.length || 1) });
        case 'filtered':
          return send({ items: first, filtered: true });
        case 'totalPages':
          return send({ items: first, totalPages: rows.length || 1 });
        case 'direct':
          return send(rows);
        default:
          throw Error('pagination');
      }
    },
  };
}

function dictionary(name) {
  return {
    write: saveTwice,
    read({ rows, url, send }) {
      if (!rows.length) return send([]);
      const shown = url.searchParams.get('page') === '2' ? 2 : 1;
      const item = rows[shown - 1];
      const meta = { total: rows.length };
      switch (name) {
        case 'map-meta':
          return send({ [shown]: item, meta });
        case 'map-pagination':
          return send({
            data: { [shown]: item, pagination: { current_page: shown, total_pages: rows.length } },
          });
        case 'map-links':
          return send({ data: { [shown]: item, links: { next: shown < rows.length ? '?page=2' : null } } });
        case 'map-all':
          return send({ 1: rows[0], 2: rows[1], meta });
        case 'array-meta':
          return send({ items: [item], meta });
        default:
          throw Error('dictionary');
      }
    },
  };
}

function reads(name) {
  const second = { disjoint: '/items/all', subset: '/items?city=Lyon', unlinked: '/drafts' }[name];
  const before = initialRead + (second ? 'fetch(' + JSON.stringify(second) + ');' : '');
  return {
    html: page(submit(sendItem, before)),
    write({ body, rows, send }) {
      rows.push({ ...body, id: 1 });
      if (name === 'subset' || name === 'disjoint') rows.push({ ...body, id: 2 });
      const omitId = ['rotating', 'rotating-safe', 'rotating-wide', 'age-wrong'].includes(name);
      send(omitId ? { ok: true } : { id: 1 }, {}, 201);
    },
    read({ rows, url, stats, send }) {
      if (second && url.pathname + url.search === second)
        return send(name === 'disjoint' ? rows.slice(1) : rows);
      if (!rows.length) return send([]);
      const first = rows[0];
      switch (name) {
        case 'subset':
        case 'disjoint':
          return send(rows.slice(0, 1));
        case 'unlinked':
          return send([]);
        case 'sibling':
          return send({ items: [], drafts: rows });
        case 'age-wrong':
          return send([{ ...first, city: 'Paris' }], { Age: '65' });
        case 'age-correct':
          return send(rows, { Age: '65' });
        case 'age-duplicate':
          return send([...rows, { ...first, id: 2 }], { Age: '65' });
        case 'hit':
          return send(rows, { 'X-Cache': 'HIT' });
        case 'hit-rfc':
          return send(rows, { 'Cache-Status': 'edge; hit; ttl=95' });
        case 'hit-cf':
          return send(rows, { 'CF-Cache-Status': 'HIT' });
        case 'hit-squid':
          return send(rows, { 'X-Cache': 'TCP_HIT' });
        case 'rotating':
          return send([{ ...first, id: 'Item ' + stats.reads }]);
        case 'rotating-wide':
          return send([{ ...first, id: 'référence-' + stats.reads }]);
        case 'rotating-safe':
          return send([{ ...first, id: 'item-' + stats.reads }]);
        case 'rotating-wrong':
          return send([{ ...first, city: 'Ville-' + stats.reads }]);
        default:
          throw Error('reads');
      }
    },
  };
}

function envelope(name) {
  return {
    read({ rows, send }) {
      switch (name) {
        case 'jsonapi':
        case 'included-absent': {
          const data = rows.map(({ id, ...attributes }) => ({ type: 'items', id, attributes }));
          return send(name === 'jsonapi' ? { data, included: [] } : { data });
        }
        case 'labels':
          return send({ items: rows, labels: [] });
        case 'old-labels':
          return send({ items: rows, labels: [{ title: 'Tools', id: 5 }] });
        case 'included-collision':
          return send({ items: rows, labels: rows.map((r) => ({ id: r.id, title: 'Tools' })) });
        case 'canonical':
          return send({ items: rows });
        case 'drafts-empty':
          return send({ items: rows, drafts: [] });
        case 'drafts-only':
          return send({ drafts: rows });
        case 'pending-only':
          return send({ pending: rows });
        case 'validation-errors':
          return send({ items: rows, validationErrors: [] });
        case 'nested-filter':
          return send({ items: rows, meta: { pagination: { filtered: true } } });
        case 'next-snake':
          return send({ items: rows, next_page: 2 });
        case 'next-boxed':
          return send({ items: rows, meta: { links: { next: '?page=2' } } });
        case 'double-headers':
          return send(rows, { 'x-total-count': '1', 'x-total': '2' });
        default:
          throw Error('envelope');
      }
    },
  };
}

function relations(name) {
  const form = name === 'named-path' ? base.replace('name="city"', 'name="supplier.city"') : base;
  return {
    html: page(submit(), form),
    write({ rows, body, send }) {
      const record = { id: 1, title: body.title };
      // Les identifiants 2 et 3 désignent des entités distinctes de la fiche 1.
      const changes = {
        proper: { city: body.city },
        'named-path': { supplier: { id: 2, city: body['supplier.city'] } },
        'proper-address': { address: { city: body.city } },
        'other-supplier': { supplier: { id: 2, city: 'Paris' } },
        'same-supplier': { supplier: { id: 2, city: 'Lyon' } },
        'same-entity': { company: { id: 2, city: 'Lyon' } },
        'related-location': { warehouse: { id: 2, city: 'Paris' } },
        'other-author': { author: { id: 2, city: 'Paris' } },
        'two-entities': { source: { id: 2, title: body.title }, destination: { id: 3, city: 'Lyon' } },
        missing: {},
      };
      if (!Object.hasOwn(changes, name)) throw Error('relations');
      if (name === 'two-entities') delete record.title;
      rows.push({ ...record, ...changes[name] });
      send({ id: 1 }, {}, 201);
    },
  };
}

module.exports = { pagination, dictionary, reads, envelope, relations };
