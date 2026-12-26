'use strict';
const config = JSON.parse(document.getElementById('settings').textContent);
const initial = () => Object.fromEntries(config.fields.map((field) => [field.key, '']));
const visible = config.fields.slice(0, config.columns);
const endpoint = config.endpoint;

async function refresh() {
  const reply = await fetch(endpoint, { cache: 'no-store' });
  if (!reply.ok) throw new Error('Unavailable');
  return reply.json();
}

async function createRecord(data) {
  const reply = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const record = await reply.json();
  if (!reply.ok) throw new Error('Could not save');
  return record;
}

function mergeRecord(rows, record) {
  return [record, ...rows.filter((row) => row.id !== record.id)];
}

function collection(h, rows) {
  const heading = h('h2', { key: 'title', id: 'list-title' }, config.collection);
  const body =
    rows.length === 0
      ? h('p', { key: 'note', className: 'muted' }, config.empty)
      : config.layout === 'tiles'
        ? h(
            'ul',
            { key: 'body', className: 'tiles' },
            rows.map((row) =>
              h(
                'li',
                { key: row.id },
                visible.map(({ key, label }, i) =>
                  i === 0
                    ? h('a', { key, href: config.path + '/' + row.id }, row[key])
                    : h('p', { key }, label + ' · ' + row[key]),
                ),
              ),
            ),
          )
        : h('div', { key: 'body', className: 'scroll' }, [
            h('table', { key: 'table' }, [
              h('thead', { key: 'head' }, [
                h(
                  'tr',
                  { key: 'labels' },
                  visible.map((field) => h('th', { key: field.key, scope: 'col' }, field.label)),
                ),
              ]),
              h(
                'tbody',
                { key: 'rows' },
                rows.map((row) =>
                  h(
                    'tr',
                    { key: row.id },
                    visible.map(({ key }, i) =>
                      h(
                        'td',
                        { key },
                        i === 0
                          ? [h('a', { key: 'detail', href: config.path + '/' + row.id }, row[key])]
                          : row[key],
                      ),
                    ),
                  ),
                ),
              ),
            ]),
          ]);
  return h('section', { key: 'list', className: 'list', 'aria-labelledby': 'list-title' }, [heading, body]);
}

function view(h, model) {
  const controls = config.fields.map((field) => {
    const attributes = {
      key: field.key,
      name: field.key,
      id: 'field-' + field.key,
      required: true,
      value: model.values[field.key],
      [model.changeEvent(field)]: (event) => model.change(field.key, event.target.value),
    };
    if (config.materialCombobox && field.key === 'materiau') {
      attributes.onKeydown = (event) => {
        if (event.key === 'Enter') event.preventDefault();
      };
    }
    const widget = field.options
      ? h('select', attributes, [
          h('option', { key: 'empty', value: '', disabled: true }, config.choose),
          ...field.options.map((item) => h('option', { key: item, value: item }, item)),
        ])
      : h('input', { ...attributes, type: 'text', maxLength: 160, autoComplete: 'off' });
    return h('label', { key: field.key }, [h('span', { key: 'caption' }, field.label), widget]);
  });
  const submit = { key: 'submit', type: 'submit' };
  if (config.keyShortcut) {
    submit.onKeyDown = (event) => {
      if (event.key === 'Enter' && event.target.form.checkValidity()) void model.save();
    };
  }
  return [
    h('section', { key: 'entry', className: 'entry', 'aria-labelledby': 'title' }, [
      h('h1', { key: 'title', id: 'title' }, config.title),
      h('p', { key: 'intro' }, config.intro),
      h(
        'form',
        {
          key: 'create',
          id: 'create',
          method: 'post',
          action: config.endpoint,
          onSubmit: (event) => {
            event.preventDefault();
            void model.save();
          },
        },
        [...controls, h('button', submit, config.action)],
      ),
      h('p', { key: 'feedback', role: 'status', 'aria-live': 'polite' }, model.feedback),
    ]),
    collection(h, model.rows),
  ];
}
