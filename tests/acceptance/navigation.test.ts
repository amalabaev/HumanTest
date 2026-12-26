import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { preview, audit } from '../../src/runner/run';
import { optionsFor } from '../../src/core/rules';
import { basicForm, html, json, local, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
const basic = {
  gestures: ['click'] as ['click'],
  repetitions: 1,
  observationMs: 1300,
  settleMs: 220,
  actionMs: 2300,
};
const create = submitJS(
  'await fetch("/api/add",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(row)});',
);

for (const mode of ['visited', 'unknown', 'duplicate', 'wrong', 'paged'] as const) {
  test(
    'HTML return notice preserves an already visited collection without guessing a new URL · ' + mode,
    async (t) => {
      const rows: { title: string; city: string }[] = [];
      let unfiltered = 0;
      const app = await local((req, res, url, body) => {
        if (req.method === 'GET' && url.pathname === '/items/new') return html(res, basicForm(''));
        if (req.method === 'POST' && url.pathname === '/items') {
          const form = new URLSearchParams(body);
          const city = form.get('city')!;
          const row = { title: form.get('title')!, city: mode === 'wrong' ? city + ' altered' : city };
          rows.push(row);
          if (mode === 'duplicate') rows.push({ ...row });
          res.writeHead(303, { location: '/?added=' + rows.length });
          res.end();
          return;
        }
        if (req.method === 'GET' && url.pathname === '/') {
          if (!url.search) unfiltered++;
          const visible = url.search ? rows.slice(-1) : rows;
          return html(
            res,
            '<a href="/items/new">Create item</a>' +
              (visible.length
                ? '<table' +
                  (mode === 'paged' ? ' data-total-count="50"' : '') +
                  '><thead><tr><th>Title</th><th>City</th></tr></thead><tbody>' +
                  visible
                    .map((x) => '<tr><th scope="row">' + x.title + '</th><td>' + x.city + '</td></tr>')
                    .join('') +
                  '</tbody></table>'
                : '<p>No items</p>'),
          );
        }
      });
      t.after(app.close);
      const direct = mode === 'unknown';
      const run = await audit(
        browser,
        optionsFor(app.origin + (direct ? '/items/new' : '/'), {
          ...basic,
          repetitions: mode === 'visited' ? 2 : 1,
        }),
      );
      const trial = run.results[0].trials[0];
      assert.equal(trial.evidence.level, 'html');
      assert.equal(unfiltered === 0, direct);
      assert.equal(app.requests.filter((r) => r.method === 'POST').length, mode === 'visited' ? 2 : 1);
      if (mode === 'visited') {
        assert.equal(run.status, 'pass', JSON.stringify(run));
        assert.equal(trial.evidence.collection, true);
        assert.equal(run.followUp?.results.filter((r) => r.outcome === 'found').length, 2);
      } else if (mode === 'duplicate') {
        assert.equal(trial.outcome, 'duplicate', JSON.stringify(trial));
      } else if (mode === 'wrong') assert.equal(trial.outcome, 'wrong-value', JSON.stringify(trial));
      else {
        assert.equal(trial.outcome, 'observed', JSON.stringify(trial));
        assert.equal(trial.evidence.collection, false);
      }
    },
  );
}

test('an unrelated lookup list cannot hide the breadcrumb back to a real SPA collection', async (t) => {
  const items: unknown[] = [];
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/contacts/new') {
      return html(
        res,
        '<nav><a href="/cities">Cities</a><a href="/contacts">Contacts</a></nav>' +
          '<script>fetch("/api/categories")</script>' +
          basicForm(create),
      );
    }
    if (url.pathname === '/api/categories') return json(res, [{ id: 2, title: 'Local' }]);
    if (url.pathname === '/contacts') return html(res, '<script>fetch("/api/contacts/list")</script>');
    if (url.pathname === '/api/contacts/list') return json(res, items);
    if (url.pathname === '/api/add' && req.method === 'POST') {
      items.push({ id: items.length + 1, ...JSON.parse(body) });
      return json(res, {}, 201);
    }
  });
  t.after(app.close);
  const run = await audit(browser, optionsFor(app.origin + '/contacts/new', { ...basic, repetitions: 2 }));
  assert.equal(run.results[0].trials[0].evidence.origin, 'linked-list', JSON.stringify(run));
  assert.equal(run.followUp?.status, 'pass', JSON.stringify(run));
  assert.equal(
    app.requests.some((r) => r.path === '/cities'),
    false,
  );
  assert.equal(items.length, 2);
});

for (const mode of ['head', 'anchor', 'unrelated', 'ambiguous', 'action', 'filtered'] as const) {
  test('API collection advertised by the HTML document needs a matching write · ' + mode, async (t) => {
    const items: unknown[] = [];
    const path =
      mode === 'unrelated'
        ? '/api/companies'
        : mode === 'action'
          ? '/api/contacts/delete'
          : mode === 'filtered'
            ? '/api/contacts?scope=mine'
            : '/api/contacts/all';
    const rel =
      mode === 'anchor'
        ? '<a rel="collection" href="' + path + '">All contacts</a>'
        : '<link rel="collection" href="' +
          path +
          '">' +
          (mode === 'ambiguous' ? '<link rel="collection" href="/api/others">' : '');
    const app = await local((req, res, url, body) => {
      if (url.pathname === '/contacts/new')
        return html(
          res,
          rel +
            basicForm(
              submitJS(
                'await fetch("/api/contacts/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
              ),
            ),
        );
      if (url.pathname === '/api/contacts/create' && req.method === 'POST') {
        items.push({ id: 1, ...JSON.parse(body) });
        res.writeHead(204);
        res.end();
        return;
      }
      if (url.pathname === '/api/contacts/all') return json(res, items);
    });
    t.after(app.close);
    const options = optionsFor(app.origin + '/contacts/new', { ...basic, observationMs: 900 });
    const plan = await preview(browser, options);
    assert.equal(plan.available, true);
    assert.ok(app.requests.every((r) => !r.path.startsWith('/api/')));
    const run = await audit(browser, options);
    const calls = app.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/api/'));
    if (mode === 'head' || mode === 'anchor') {
      assert.equal(run.status, 'pass', JSON.stringify(run));
      assert.equal(run.results[0].trials[0].evidence.origin, 'linked-list');
      assert.ok(calls.length >= 2 && calls.every((r) => r.path === '/api/contacts/all'));
    } else {
      assert.equal(run.status, 'partial');
      assert.deepEqual(calls, []);
    }
    assert.equal(items.length, 1);
  });
}

test('find the creation route on an ordinary list page and reuse its observed list GET', async (t) => {
  const rows: unknown[] = [];
  const app = await local((req, res, u, body) => {
    if (u.pathname === '/')
      html(res, '<a href="/items/new">Add an item</a><script>fetch("/records/feed")</script>');
    if (u.pathname === '/items/new') html(res, basicForm(create));
    if (u.pathname === '/records/feed') json(res, { items: rows });
    if (u.pathname === '/api/add' && req.method === 'POST') {
      rows.push({ id: 1, ...JSON.parse(body) });
      json(res, { ok: true }, 201);
    }
  });
  t.after(app.close);
  const opts = optionsFor(app.origin, basic);
  const plan = await preview(browser, opts);
  assert.equal(plan.entry, 'new-link');
  assert.equal(plan.available, true);
  assert.equal(rows.length, 0);
  const result = await audit(browser, opts);
  const trial = result.results[0].trials[0];
  assert.equal(trial.outcome, 'confirmed', JSON.stringify(trial));
  assert.equal(trial.entry, 'new-link');
  assert.equal(trial.evidence.origin, 'observed-list');
  assert.equal(rows.length, 1);
});

test('the linked SPA list is opened with no mutation access before creating a record', async (t) => {
  const rows: unknown[] = [];
  const app = await local((req, res, u, body) => {
    if (u.pathname === '/articles/new')
      html(res, '<a href="/articles">Retour à la liste</a>' + basicForm(create));
    else if (u.pathname === '/articles')
      html(
        res,
        '<script>fetch("/do-not-write",{method:"POST",body:"load"}).catch(()=>{});setTimeout(()=>fetch("/api/feed"),85);</script>',
      );
    else if (u.pathname === '/api/feed') json(res, { items: rows });
    else if (u.pathname === '/api/add' && req.method === 'POST') {
      rows.push({ id: 1, ...JSON.parse(body) });
      json(res, { ok: true }, 201);
    }
  });
  t.after(app.close);
  const opts = optionsFor(app.origin + '/articles/new', basic);
  const result = await audit(browser, opts);
  const trial = result.results[0].trials[0];
  assert.equal(trial.outcome, 'confirmed', JSON.stringify(trial));
  assert.equal(trial.evidence.origin, 'linked-list');
  assert.equal(rows.length, 1);
  assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
  assert.ok(
    app.requests.findIndex((r) => r.path === '/api/feed') < app.requests.findIndex((r) => r.method === 'POST'),
  );
});
test('linked server HTML with an empty pre-write view can independently establish the saved result', async (t) => {
  let row: { title: string; city: string } | undefined;
  const app = await local((req, res, u, body) => {
    if (u.pathname === '/inventory/create')
      html(res, '<a rel="collection" href="/inventory">Inventory</a>' + basicForm(create));
    else if (u.pathname === '/inventory')
      html(
        res,
        '<table><thead><tr><th>Title</th><th>City</th></tr></thead><tbody>' +
          (row ? '<tr><td>' + row.title + '</td><td>' + row.city + '</td></tr>' : '') +
          '</tbody></table>',
      );
    else if (u.pathname === '/api/add' && req.method === 'POST') {
      row = JSON.parse(body);
      json(res, { ok: true }, 201);
    }
  });
  t.after(app.close);
  const result = await audit(browser, optionsFor(app.origin + '/inventory/create', basic));
  const trial = result.results[0].trials[0];
  assert.equal(trial.outcome, 'confirmed', JSON.stringify(trial));
  assert.equal(trial.evidence.level, 'html');
  assert.equal(trial.evidence.origin, 'linked-list');
});

test('open a single explicit creation dialog and skip actions not explicitly tied to it', async (t) => {
  const app = await local((_, res) => {
    html(
      res,
      '<button type="button" onclick="document.querySelector(\'dialog\').showModal()" aria-haspopup="dialog">New item</button>' +
        '<button onclick="fetch(\'/unrelated\')">Add another</button>' +
        '<dialog>' +
        basicForm(submitJS('localStorage.setItem("items",JSON.stringify([row]));')) +
        '</dialog>',
    );
  });
  t.after(app.close);
  const opts = optionsFor(app.origin, basic);
  const plan = await preview(browser, opts);
  assert.equal(plan.entry, 'dialog', JSON.stringify(plan));
  assert.equal(plan.available, true);
  const result = await audit(browser, opts);
  const trial = result.results[0].trials[0];
  assert.equal(trial.outcome, 'confirmed', JSON.stringify(trial));
  assert.equal(trial.evidence.level, 'local-storage');
  assert.equal(app.requests.filter((r) => r.path === '/unrelated').length, 0);
});
test('ambiguous links are not activated and sensitive/unrelated links are ignored', async (t) => {
  const app = await local((_, res) =>
    html(
      res,
      '<a href="/library/new">New book</a><a href="/authors/create">Create author</a>' +
        '<a href="/accounts/new">Create an account</a><a href="/items/new?mode=delete">New item</a>',
    ),
  );
  t.after(app.close);
  const summary = await preview(browser, optionsFor(app.origin, basic));
  assert.equal(summary.available, false);
  assert.equal(summary.reason, 'multiple-forms');
  assert.deepEqual(
    app.requests.filter((r) => r.path.includes('new') || r.path.includes('create')),
    [],
  );
});
