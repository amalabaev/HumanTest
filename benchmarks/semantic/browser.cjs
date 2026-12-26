'use strict';

const { base, page, submit, sendItem, initialRead, saveTwice } = require('./fixture.cjs');

function html(name) {
  const two = ['header', 'header-link', 'twotables', 'tworows'].includes(name);

  function rowMarkup({ id, title, city }) {
    const split = title.indexOf(' ');
    const titles = {
      'title-highlight': '<mark>' + title.slice(0, 4) + '</mark>' + title.slice(4),
      'title-wbr': title.slice(0, 4) + '<wbr>' + title.slice(4),
      'title-split': title.slice(0, 12) + '<span>' + title.slice(12) + '</span>',
      'title-space': '<span>' + title.slice(0, split) + '</span> ' + title.slice(split + 1),
    };
    const cities = {
      'city-split': '<em>' + city.slice(0, 2) + '</em>' + city.slice(2),
      'city-cut': city.slice(0, 2) + '…',
      'city-other': 'Paris',
    };
    return (
      '<tr data-id="' +
      id +
      '"><td>' +
      (titles[name] ?? title) +
      '</td><td>' +
      (cities[name] ?? city) +
      '</td></tr>'
    );
  }
  function table(rows) {
    return (
      '<table><thead><tr><th>Title</th><th>City</th></tr></thead><tbody>' +
      rows.map(rowMarkup).join('') +
      '</tbody></table>'
    );
  }

  return {
    write: two ? saveTwice : undefined,
    read({ rows, send }) {
      const headers = {};
      if (name === 'header') headers['X-Total-Count'] = String(rows.length);
      if (name === 'header-link') headers.Link = '</items?page=2>; rel="next"';
      let tables = table(name === 'tworows' ? rows : rows.slice(0, 1));
      if (name === 'twotables')
        tables = '<section>' + tables + '</section><section>' + table(rows.slice(1)) + '</section>';
      send('<!doctype html><meta charset="utf-8">' + tables, headers);
    },
  };
}

const disabled = '<button type="submit" disabled>Create item</button>';
const controlsByName = {
  native: { native: true },
  fixed: {},
  controlled: {
    on: 'document.querySelector("form").addEventListener("input",e=>{e.target.value=String(e.target.value)});',
  },
  'disabled-then-ready': {
    button: disabled,
    on: 'document.querySelector("[name=city]").oninput=()=>document.querySelector("button").disabled=false;',
  },
  'disabled-label': {
    button: disabled.replace('Create item', 'Complete fields'),
    on: 'document.querySelector("[name=city]").oninput=()=>{const b=document.querySelector("button");b.disabled=false;b.textContent="Create item"};',
  },
  'hint-before-city': {
    on: 'document.querySelector("[name=title]").oninput=e=>{const n=document.createElement("label");n.textContent="Title looks good";e.target.parentElement.after(n)};',
  },
  'rerender-stable': {
    on: 'document.querySelector("[name=title]").oninput=()=>{const n=document.querySelector("[name=city]");n.replaceWith(n.cloneNode(true))};',
  },
  'city-normalized': {
    on: 'document.querySelector("[name=city]").oninput=e=>{e.target.value=e.target.value.toUpperCase()};',
  },
  'default-number': {
    add: '<label>Quantity<input name="quantity" type="number" required value="9"></label>',
    drop: 'quantity',
  },
  'default-date': {
    add: '<label>Start<input name="start" type="date" required value="2026-12-20"></label>',
    drop: 'start',
  },
  'default-checkbox': {
    add: '<label>Featured<input name="featured" type="checkbox" checked required></label>',
    drop: 'featured',
  },
  'select-number': {
    add: '<label>Section<select name="section" required><option value="">Choose</option><option value="1">One</option></select></label>',
  },
  'select-many': {
    add: '<label>Section<select multiple name="section" required><option value="1">One</option></select></label>',
  },
  'native-time': { add: '<label>Time<input name="time" type="time" required></label>' },
  'native-datetime': {
    add: '<label>Start<input name="start" type="datetime-local" required min="2031-01-01T09:00:00" max="2031-01-02T09:00:00"></label>',
  },
  'native-datetime-short': {
    add: '<label>Start<input name="start" type="datetime-local" required min="2031-01-01T09:00" max="2031-01-02T09:00"></label>',
  },
  country: {
    add: '<label>Country<select name="country" required><option value="fr">France</option></select></label>',
  },
};

function controls(name) {
  const { native, on = '', button, add = '', drop } = controlsByName[name];
  const form = base
    .replace('<button', add + '<button')
    .replace(/<button.*?<\/button>/, (original) => button ?? original);
  return {
    html: page(native ? '' : submit(sendItem, on + initialRead), form),
    write({ body, rows, send }) {
      const row = { ...body, id: 1 };
      if (drop) {
        if (!row[drop]) throw Error('valeur absente');
        delete row[drop];
      }
      rows.push(row);
      if (native) return send('', { Location: '/items' }, 303);
      send({ id: 1 }, {}, 201);
    },
  };
}

function storage(name) {
  // Le stockage est celui de la page de test. Les scénarios réseau tiennent
  // un état serveur distinct, vide pour la copie optimiste et rempli pour la saisie automatique.
  const options = {
    direct: '[record]',
    filtered: '{items:[record],filtered:true}',
    next: '{items:[record],next:"?page=2"}',
    'meta-nested': '{items:[record],meta:{pagination:{total:2}}}',
    meta: '{items:[record],meta:{total:2}}',
    truncated: '{items:[record],truncated:true}',
    'page-size': '{items:[record],limit:1}',
    'has-more': '{items:[record],hasMore:true}',
    session: '[record]',
    network: '[record]',
  };
  const readInputs = 'const row=Object.fromEntries(new FormData(e.target.form));';
  let markup;
  if (Object.hasOwn(options, name)) {
    const target = name === 'session' ? 'sessionStorage' : 'localStorage';
    const save =
      'const record={id:1,...row};' + target + '.setItem("items",JSON.stringify(' + options[name] + '));';
    markup = page(submit(save + (name === 'network' ? sendItem : ''), name === 'network' ? initialRead : ''));
  } else if (name === 'auto-draft' || name === 'auto-draft-no-event') {
    const input =
      'document.querySelector("form").oninput=e=>{' +
      readInputs +
      'localStorage.setItem("drafts",JSON.stringify([{id:1,...row}]));};';
    markup =
      name === 'auto-draft'
        ? page(submit('', input))
        : page(input, base.replace('type="submit"', 'type="button"'));
  } else if (name === 'auto-network') {
    const input = 'document.querySelector("[name=city]").oninput=async e=>{' + readInputs + sendItem + '};';
    markup = page(submit('', initialRead + input));
  } else {
    throw Error('storage');
  }
  return {
    html: markup,
    expectedWrites: ['network', 'auto-network'].includes(name) ? 1 : 0,
    write({ body, rows, send }) {
      if (name === 'auto-network') rows.push({ ...body, id: 1 });
      send({ id: 1 }, {}, 201);
    },
  };
}

module.exports = { html, controls, storage };
