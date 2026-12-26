'use strict';

const { setTimeout: wait } = require('node:timers/promises');
const { base, page, submit } = require('./fixture.cjs');

// Les huit réponses correspondent à des opérations fixes de l'application.
// La fixture n'exécute pas de schéma et ne consulte pas le parseur de HumanTest.
function graph(name) {
  const queries = {
    filtered: 'query Read {items(active:true){id title city}}',
    'split-root': 'query Read {items {id title city} favorites {id title city}}',
    'nested-id': 'query Read {workspace {id items {id title city}}}',
    'split-ids': 'query Read {items {id title city} cities {id city}}',
    fragment: 'query Read {...ItemList} fragment ItemList on Query {items {id title city}}',
    pager: 'query Read {items(first:1){id title city}}',
  };
  const query = queries[name] ?? 'query Read {items {id title city}}';
  const mutation = 'mutation Create($input: ItemInput!) {createItem(input:$input){id}}';
  const gql =
    'const gql=(query,variables)=>fetch("/graphql",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query,variables})});';
  const load = 'gql(' + JSON.stringify(query) + ',{});';
  const write = 'await gql(' + JSON.stringify(mutation) + ',{input:row});';
  const postOnly = name === 'post-only';
  const script = submit(write + (postOnly ? load : ''), gql + (postOnly ? '' : load));

  return {
    query,
    html: page(script, base.replace('/items', '/graphql')),
    write({ body, rows, send }) {
      if (body.query !== mutation) throw Error('graph');
      const row = body.variables.input;
      rows.push({ ...row, id: 1, active: true });
      if (!['split-root', 'split-ids'].includes(name)) rows.push({ ...row, id: 2, active: false });
      send({ data: { createItem: { id: 1 } } });
    },
    read({ rows, send }) {
      switch (name) {
        case 'filtered':
          return send({ data: { items: rows.filter((r) => r.active) } });
        case 'pager':
          return send({ data: { items: rows.slice(0, 1) } });
        case 'nested-id':
          return send({ data: { workspace: { id: 123, items: rows } } });
        case 'split-root':
          return send({ data: { items: [], favorites: rows } });
        case 'split-ids':
          return send({ data: { items: [], cities: rows.map((row) => ({ id: row.id, city: 'Paris' })) } });
        default:
          return send({ data: { items: rows } });
      }
    },
  };
}

function timing(name, delayMs = 760) {
  const changeMs = 1350;
  let started;
  return {
    write({ body, rows, send, res, after }) {
      started = performance.now();
      rows.push({ ...body, id: 1 });
      if (name.startsWith('late-') || name.startsWith('slow-')) {
        after(changeMs, () => rows.push({ ...body, id: 2 }));
        return send({ id: 1 }, {}, name === 'late-accepted' ? 202 : 201);
      }
      if (name.startsWith('chunked-')) {
        // Les en-têtes partent immédiatement. Le refus annule la ligne
        // provisoire au moment où le dernier fragment du corps arrive.
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"ok":');
        after(name === 'chunked-short' ? 150 : changeMs, () => {
          rows.length = 0;
          if (!res.destroyed) res.end('false}');
        });
        return;
      }
      send({ id: 1 }, {}, 201);
    },
    async read({ rows, stats, send }) {
      if (started === undefined) return send([]);
      const elapsed = performance.now() - started;
      if (name.startsWith('slow-') && stats.reads === 2) {
        const snapshot = rows.slice();
        await wait(delayMs);
        return send(snapshot);
      }
      if (name.startsWith('intermittent') && elapsed < 1180) return send({ error: 'initializing' }, {}, 503);
      if (name === 'detail-long' && elapsed < changeMs) return send(rows[0]);
      send(rows);
    },
  };
}

module.exports = { graph, timing };
