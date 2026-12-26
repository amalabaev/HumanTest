'use strict';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value).replace(/[&<>"']/g, (token) => entities[token]);
const pack = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const icon =
  '<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="1" y="1" width="38" height="38" rx="10" fill="currentColor"/><path d="M11 12h18v16H11zm5 0v16m4-10h5m-5 5h5" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';

module.exports = function pages(app) {
  const fr = app.lang === 'fr';
  const path = '/' + app.slug;
  const config = {
    title: app.title,
    intro: app.intro,
    action: app.action,
    collection: app.collection,
    endpoint: app.endpoint,
    path,
    layout: app.layout,
    fields: app.fields,
    columns: app.projection || app.fields.length,
    materialCombobox: app.keyboard === 'material',
    keyShortcut: app.keyboard === 'shortcut',
    choose: fr ? 'Choisissez un secteur' : 'Choose an option',
    success: fr ? 'Fiche enregistrée.' : 'Entry saved.',
    failure: fr ? 'Erreur lors de l’enregistrement.' : 'Could not save entry.',
    empty: fr ? 'Aucune fiche.' : 'No entries yet.',
  };
  const fields = app.fields.slice(0, config.columns);
  function page(title, content, view, interactive = false) {
    const scripts = [];
    const client = interactive && app.framework !== 'html';
    if (interactive) scripts.push('observe');
    if (client) {
      if (app.framework === 'react') scripts.push('vendor-react', 'vendor-react-dom');
      if (app.framework === 'vue') scripts.push('vendor-vue');
      scripts.push('common', app.framework);
    }
    return [
      '<!doctype html><html lang="' + app.lang + '" data-theme="' + app.palette + '"><head>',
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
      '<meta name="view" content="' + view + '">',
      '<title>' + esc(title) + ' · ' + esc(app.brand) + '</title>',
      '<link rel="stylesheet" href="/assets/site.css">',
      '<link rel="icon" href="data:,">',
      client ? '<script type="application/json" id="settings">' + pack(config) + '</script>' : '',
      scripts.map((name) => '<script defer src="/assets/' + name + '.js"></script>').join(''),
      '</head><body><header><div>' + icon + esc(app.brand) + '</div></header>',
      '<main id="app">' + content + '</main></body></html>',
    ].join('');
  }

  function form() {
    const button =
      '<button type="submit"' +
      (app.outsideButton ? ' form="create"' : '') +
      '>' +
      esc(app.action) +
      '</button>';
    return [
      '<section class="entry" aria-labelledby="title"><h1 id="title">' + esc(app.title) + '</h1>',
      '<p>' + esc(app.intro) + '</p>',
      '<form id="create" method="post" action="' + app.endpoint + '">',
      app.fields
        .map(
          (f) =>
            '<label for="field-' +
            f.key +
            '"><span>' +
            esc(f.label) +
            '</span><input type="text" id="field-' +
            f.key +
            '" name="' +
            f.key +
            '" maxlength="160" autocomplete="off" required></label>',
        )
        .join(''),
      app.outsideButton ? '</form>' + button : button + '</form>',
      '<p role="status" aria-live="polite"></p></section>',
    ].join('');
  }

  function list(rows) {
    const link = (row, key) => '<a href="' + path + '/' + row.id + '">' + esc(row[key]) + '</a>';
    const entries =
      app.layout === 'tiles'
        ? '<ul class="tiles">' +
          rows
            .map(
              (row) =>
                '<li>' +
                fields
                  .map(({ key, label }, index) =>
                    index === 0 ? link(row, key) : '<p>' + esc(label) + ' · ' + esc(row[key]) + '</p>',
                  )
                  .join('') +
                '</li>',
            )
            .join('') +
          '</ul>'
        : '<div class="scroll"><table><thead><tr>' +
          fields.map((f) => '<th scope="col">' + esc(f.label) + '</th>').join('') +
          '</tr></thead><tbody>' +
          rows
            .map(
              (row) =>
                '<tr>' +
                fields
                  .map(({ key }, index) => '<td>' + (index === 0 ? link(row, key) : esc(row[key])) + '</td>')
                  .join('') +
                '</tr>',
            )
            .join('') +
          '</tbody></table></div>';
    return (
      '<section class="list" aria-labelledby="list-title"><h2 id="list-title">' +
      esc(app.collection) +
      '</h2>' +
      entries +
      '</section>'
    );
  }

  function home(view, rows) {
    const body =
      app.framework === 'html' ? form() + list(rows) : app.framework === 'dom' ? form() + list([]) : '';
    return page(app.title, body, view, true);
  }

  function directory(view, rows) {
    const body = list(rows) + '<nav><a href="/">' + esc(app.title) + '</a></nav>';
    return page(app.collection, '<div class="detail">' + body + '</div>', view);
  }

  function detail(view, record, justCreated) {
    const title = fr ? 'Détail de la fiche' : 'Entry details';
    const body = [
      '<article class="detail"><h1>' + title + '</h1>',
      justCreated ? '<p role="status">' + config.success + '</p>' : '',
      '<dl>' +
        fields
          .map(({ key, label }) => '<dt>' + esc(label) + '</dt><dd>' + esc(record[key]) + '</dd>')
          .join('') +
        '</dl>',
      '<nav><a href="' + path + '">' + esc(app.collection) + '</a>',
      '<a href="/">' + esc(app.title) + '</a></nav></article>',
    ].join('');
    return page(title, body, view);
  }
  return { home, directory, detail };
};
