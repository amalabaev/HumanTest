import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { readHtml } from '../../src/evidence/html';

describe('independent HTML read', { concurrency: false }, () => {
  let browser: Browser;
  let page: Page;
  let markup = '';
  let requests = 0;

  before(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', async (route) => {
      requests++;
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: markup });
    });
  });
  after(async () => {
    await browser?.close();
  });

  async function observe(html: string, path = '/records', head = '') {
    markup =
      '<!doctype html><html lang="fr"><meta charset="utf-8">' + head + '<body>' + html + '</body></html>';
    // A same-document fragment navigation would keep the previous fixture.
    if (path.includes('#')) await page.goto('about:blank');
    await page.goto('http://127.0.0.1:45678' + path);
    const before = requests;
    const samples = await readHtml(page);
    assert.equal(requests, before, 'observation does not navigate or fetch');
    assert.ok(samples.every((s) => s.source === 'html' && !s.linked));
    assert.equal(new Set(samples.map((s) => s.key)).size, samples.length);
    return samples;
  }

  it('keeps named columns and an opaque stable group key across reads', async () => {
    const shell = (body: string) =>
      '<table id="unpublished-id"><thead><tr><th>Nom</th><th>Courriel</th><th>Ville</th></tr></thead>' +
      '<tbody>' +
      body +
      '</tbody></table>';
    const [empty] = await observe(shell(''), '/team-priv/Documents');
    assert.equal(empty.shape, 'collection');
    assert.equal(empty.partial, false);
    assert.deepEqual(empty.records, []);
    const [rich] = await observe(
      shell(
        '<tr data-record-id="k2"><td>Ana</td><td><a href="mailto:a@example.test">a@example.test</a></td><td>Liège</td></tr>',
      ),
      '/team-priv/Documents?created=1',
    );
    assert.equal(empty.key, rich.key);
    assert.doesNotMatch(rich.key, /unpublished|team-priv|Documents|a@example/);
    assert.equal(rich.records.length, 1);
    assert.deepEqual(rich.records[0], { id: 'k2', Nom: 'Ana', Courriel: 'a@example.test', Ville: 'Liège' });
    const [other] = await observe(shell(''), '/other');
    assert.notEqual(rich.key, other.key);
  });

  it('handles spanning column headings and disambiguates repeated leaf names', async () => {
    const [result] = await observe(
      '<table><thead>' +
        '<tr><th rowspan="2">Nom</th><th colspan="2">Maison</th><th colspan="2">Bureau</th></tr>' +
        '<tr><th>Ville</th><th>Code postal</th><th>Ville</th><th>Code postal</th></tr></thead>' +
        '<tbody><tr><th scope="row">Nina</th><td>Paris</td><td>75001</td><td>Rennes</td><td>35000</td></tr></tbody>' +
        '<tfoot><tr><td colspan="5">Total 1</td></tr></tfoot></table>',
    );
    assert.deepEqual(result.records, [
      {
        Nom: 'Nina',
        'Maison Ville': 'Paris',
        'Maison Code postal': '75001',
        'Bureau Ville': 'Rennes',
        'Bureau Code postal': '35000',
      },
    ]);
    assert.equal(result.partial, false);
  });

  it('preserves words split by inline highlights and wrapping opportunities in table headers and cells', async () => {
    const titles = [
      'Dossier Ht3049',
      '<mark>Doss</mark>ier Ht3049',
      'Doss<wbr>ier Ht3049',
      'Dossier Ht30<span>49</span>',
      '<span>Dossier</span> Ht3049',
      '<span>Dossier </span><span>Ht3049</span>',
      '<span>Dossier</span> <span>Ht3049</span>',
      '<span>Dossier</span><span> Ht3049</span>',
      'Do<em>ss<strong>ie</strong></em>r&nbsp;Ht3049',
    ];
    const [sample] = await observe(
      '<table><tr><th><mark>Ti</mark>tle</th><th>Ci<wbr>ty</th></tr>' +
        titles.map((title) => '<tr><td>' + title + '</td><td><em>Ly</em>on</td></tr>').join('') +
        '</table>',
    );
    assert.deepEqual(
      sample.records,
      titles.map(() => ({ Title: 'Dossier Ht3049', City: 'Lyon' })),
    );
  });

  it('keeps actual separators and differences, and never imports hidden or private inline text', async () => {
    const [sample] = await observe(
      '<table><tr><th>Title</th><th>City</th></tr>' +
        '<tr><td>Doss<span hidden>omit</span>ier<br>Ht3049</td><td><em>Ly</em> on</td></tr>' +
        '<tr><td>Dossier<span style="display:none">omit</span> Ht3049</td><td><span>Ly</span>…</td></tr>' +
        '<tr><td><div>Dossier</div><div>Ht3049</div></td><td><b>Pa</b>ris</td></tr>' +
        '<tr><td>Dos<span style="color: transparent">omit</span>sier Ht3049</td>' +
        '<td>Ly<span aria-hidden="true">omit</span>on</td></tr></table>',
    );
    assert.deepEqual(
      sample.records,
      ['Ly on', 'Ly…', 'Paris', 'Lyon'].map((City) => ({ Title: 'Dossier Ht3049', City })),
    );
    const protectedRows = await observe(
      '<table><tr><th>Nom</th><th><b>Mot</b><em>de passe</em></th></tr>' +
        '<tr><td>Ana</td><td>omit</td></tr></table><article><b>Bearer</b><span>omitABCDEFGH</span></article>',
    );
    assert.deepEqual(
      protectedRows.flatMap((s) => s.records),
      [{ Nom: 'Ana' }],
    );
  });

  it('keeps inline fragments intact in named, paired and anonymous card fields', async () => {
    const [sample] = await observe(
      '<ul>' +
        '<li><b data-field="City"><em>Ly</em>on</b></li>' +
        '<li>City: <mark>Ly</mark>on</li><li><strong>City:</strong> Ly<wbr>on</li>' +
        '<li><span>Ly</span><span>on</span></li><li>Doss<wbr>ier Ht3049</li>' +
        '<li><span data-field="Title">Doss<wbr>ier Ht3049</span><span data-field="City">Ly<em>on</em></span></li></ul>',
    );
    assert.deepEqual(sample.records, [
      { City: 'Lyon' },
      { City: 'Lyon' },
      { City: 'Lyon' },
      { __text: 'Lyon' },
      { __text: 'Dossier Ht3049' },
      { Title: 'Dossier Ht3049', City: 'Lyon' },
    ]);
  });

  it('keeps headers, custom labels and explicit empty values when row cells are reordered', async () => {
    const [result] = await observe(
      '<table><tr><th id="one">First</th><th id="two">Second</th><th>Third</th></tr>' +
        '<tr><td headers="two">B</td><td headers="one">A</td><td data-label="Memo"></td></tr></table>',
    );
    assert.deepEqual(result.records, [{ Second: 'B', First: 'A', Memo: '' }]);
  });

  it('reads key/value tables and separate description lists as details', async () => {
    const result = await observe(
      '<table><tr><th>Prénom</th><td>Julie</td></tr><tr><th>Nom</th><td>Martin</td></tr></table>' +
        '<article data-id="a-3"><dl><dt>Given name</dt><dd>Alex</dd><dt>City</dt><dd>Bath</dd></dl></article>',
    );
    assert.deepEqual(
      result.map((s) => s.shape),
      ['detail', 'detail'],
    );
    assert.deepEqual(result[0].records, [{ Prénom: 'Julie', Nom: 'Martin' }]);
    assert.deepEqual(result[1].records, [{ id: 'a-3', 'Given name': 'Alex', City: 'Bath' }]);
  });

  it('supports ARIA grids with sparse cell indices and partial virtual rows', async () => {
    const [result] = await observe(
      '<div role="grid" aria-rowcount="500"><div role="rowgroup">' +
        '<div role="row"><div role="columnheader">Nom</div><div role="columnheader">Ville</div><div role="columnheader">Note</div></div>' +
        '<div role="row" data-row-id="r1" aria-rowindex="82"><div role="gridcell">Romy</div><div role="gridcell" aria-colindex="3">Bonjour</div></div>' +
        '</div></div>',
    );
    assert.deepEqual(result.records, [{ id: 'r1', Nom: 'Romy', Note: 'Bonjour' }]);
    assert.equal(result.partial, true);
  });

  it('preserves duplicate rows and ignores UI actions and unrelated links', async () => {
    const [result] = await observe(
      '<section><ul aria-label="Contacts">' +
        '<li data-id="32"><span class="name">Ana</span><span data-field="ville">Tours</span><button>Delete</button></li>' +
        '<li><a href="/records/33">Ana</a> <em>Tours</em><a href="/records/33/edit">Edit</a></li>' +
        '<li>Ana Tours</li><li>Ana Tours</li></ul></section>',
    );
    assert.deepEqual(result.records, [
      { id: '32', name: 'Ana', ville: 'Tours' },
      { id: '33', __text: 'Ana Tours' },
      { __text: 'Ana Tours' },
      { __text: 'Ana Tours' },
    ]);
    assert.equal(result.partial, false);
  });

  it('collects structured cards and gives a lone article detail scope', async () => {
    const result = await observe(
      '<section class="cards"><article data-id="a1"><header><h3>Nora</h3></header><p>Ville : Brest</p></article>' +
        '<article data-id="a2"><header><h3>Eve</h3></header><p><strong>Ville:</strong> Lorient</p></article></section>' +
        '<main><article itemtype="https://schema.org/Person"><span itemprop="givenName">Paul</span><p>Ville : Laval</p></article></main>',
    );
    assert.equal(result[0].shape, 'collection');
    assert.deepEqual(result[0].records, [
      { id: 'a1', Ville: 'Brest', __text: 'Nora' },
      { id: 'a2', Ville: 'Lorient', __text: 'Eve' },
    ]);
    assert.equal(result[1].shape, 'detail');
    assert.deepEqual(result[1].records, [{ givenName: 'Paul', Ville: 'Laval' }]);
  });

  it('reads slotted records in an open shadow root', async () => {
    const [result] = await observe(
      '<people-list><span data-field="city">Paris</span></people-list>' +
        '<script>document.querySelector("people-list").attachShadow({mode:"open"}).innerHTML=' +
        '"<div role=list><div role=listitem><span data-field=name>Kai</span><slot></slot></div></div>";</script>',
    );
    assert.equal(result.shape, 'collection');
    assert.deepEqual(result.records, [{ name: 'Kai', city: 'Paris' }]);
  });

  it('does not treat success messages, controls, navigation or a preview as evidence', async () => {
    const result = await observe(
      '<nav><ul><li>saved@example.test</li></ul></nav>' +
        '<ul><li><a href="/">Home</a></li><li><a href="/login">Sign in</a></li></ul>' +
        '<form><input value="saved@example.test"><ul><li>saved@example.test</li></ul></form>' +
        '<output><ul><li>saved@example.test</li></ul></output>' +
        '<div role="status"><article>saved@example.test</article></div>' +
        '<article class="flash">Contact créé saved@example.test</article>' +
        '<article class="preview">saved@example.test</article>' +
        '<aside><table><tr><td>saved@example.test</td></tr></table></aside>' +
        '<code><ul><li>saved@example.test</li></ul></code>' +
        '<ul><li>Enregistré ! saved@example.test</li><li>Saved contact saved@example.test</li></ul>' +
        '<script>window.opened=false;document.onclick=()=>{window.opened=true}</script>',
    );
    assert.deepEqual(
      result.flatMap((s) => s.records),
      [],
    );
    assert.equal(await page.evaluate(() => Reflect.get(window, 'opened')), false);
  });

  it('omits hidden, pending, optimistic and CSS-clipped rows and limits claims about completeness', async () => {
    const [result] = await observe(
      '<ol>' +
        '<li>Actual</li><li hidden>Hidden</li><li style="display:none">Hidden</li><li aria-hidden="true">Hidden</li>' +
        '<li class="sr-only">Hidden</li><li style="visibility:hidden">Hidden</li><li style="opacity:0">Hidden</li>' +
        '<li style="height:1px; width:1px; overflow:hidden">Hidden</li><li class="optimistic">Pending</li>' +
        '<li class="is-pending">Pending</li><li style="position:absolute;left:-10000px">Hidden</li></ol>',
    );
    assert.deepEqual(result.records, [{ __text: 'Actual' }]);
    assert.equal(result.partial, true);
  });

  it('does not transport hidden cells, credentials, or sensitive columns', async () => {
    const [result] = await observe(
      '<table><thead><tr><th>ID</th><th>Password</th><th>Nom</th><th>Clé API</th><th hidden>Secret</th></tr></thead>' +
        '<tbody><tr><td>9</td><td>hidden-A</td><td>Bob<span hidden>hidden-B</span><input value="hidden-C"></td>' +
        '<td>hidden-D</td><td>hidden-E</td></tr></tbody></table>' +
        '<article><dl><dt>Secret</dt><dd>hidden-F</dd></dl></article>',
    );
    assert.deepEqual(result.records, [{ id: '9', Nom: 'Bob' }]);
    const secrets = await observe(
      '<ul><li>Bearer abcdefghijk</li><li data-field="apiKey">hidden-G</li>' +
        '<li>login@example.test <kbd>hidden-H</kbd></li><li><b>Mot de passe</b> hidden-X</li></ul>',
    );
    assert.doesNotMatch(JSON.stringify(secrets), /hidden-|abcdefghijk/);
    assert.deepEqual(secrets[0].records, [{ __text: 'login@example.test' }]);
  });

  it('withholds ambiguous identities and secret or external link paths', async () => {
    const [sample] = await observe(
      '<ol><li>Record A <a href="/entries/22">Details</a><a href="/other/84">Open</a></li>' +
        '<li>Record B <a href="https://third.example/people/555">Open</a></li>' +
        '<li>Record C <a href="/records?secret=avoid&id=41">Open</a></li>' +
        '<li data-id="abcDEF_1">Record D <a href="/unsafe?cookie=avoid">Open</a></li></ol>',
    );
    assert.deepEqual(sample.records, [
      { __text: 'Record A' },
      { __text: 'Record B' },
      { id: '41', __text: 'Record C' },
      { id: 'abcDEF_1', __text: 'Record D' },
    ]);
    assert.doesNotMatch(JSON.stringify(sample), /avoid|cookie|third\.example/i);
  });

  it('marks partial reads from pagination, virtualization, search and filter cues', async () => {
    const html = '<ul><li>Result example</li></ul>';
    for (const marker of [
      html + '<a href="/records?page=2">next</a>',
      html + '<nav aria-label="Pagination">1 2 3</nav>',
      html + '<button>Afficher plus</button>',
      '<input type="search" value="smith">' + html,
      '<section class="virtualized-list">' + html + '</section>',
      '<ul data-total="40"><li>Result example</li></ul>',
      '<ul><li aria-posinset="20" aria-setsize="42">Result example</li></ul>',
      html + '<p>1–10 sur 30</p>',
    ]) {
      const samples = await observe(marker);
      assert.equal(
        samples.find((s) => s.records.some((r) => r.__text === 'Result example'))?.partial,
        true,
        marker,
      );
    }
    for (const query of ['page=2', 'q=smith', 'status=open', 'filter%5Bname%5D=smith', 'cursor=abc']) {
      const [partial] = await observe(html, '/records?' + query);
      assert.equal(partial.partial, true, query);
    }
  });

  it('does not mix separate paginated and unpaginated sections', async () => {
    const result = await observe(
      '<section><ul><li>One</li></ul><button>Load more</button></section>' +
        '<section><ul><li>Two</li></ul></section>',
    );
    assert.deepEqual(
      result.map((s) => s.partial),
      [true, false],
    );
  });

  it('recognizes head and body navigation relations without following or counting disabled links', async () => {
    const list = '<ul><li>Entry</li></ul>';
    for (const rel of ['next', 'prev', 'alternate NeXt']) {
      const [sample] = await observe(list, '/records', '<link rel="' + rel + '" href="/more">');
      assert.equal(sample.partial, true);
    }
    for (const control of [
      '<a rel="next" href="/more">→</a>',
      '<nav><a rel="alternate NEXT" href="/more">→</a></nav>',
      '<link rel="next" href="/more">',
    ]) {
      const [sample] = await observe(list + control);
      assert.equal(sample.partial, true);
    }
    for (const control of [
      '<a rel="next" aria-disabled="true" href="/more">Next</a>',
      '<nav><a rel="next" disabled href="?page=2">Next</a></nav>',
      '<nav><span class="disabled"><a rel="next" href="/more">Next</a></span></nav>',
      '<a rel="not-next" href="/more">→</a>',
    ]) {
      const [sample] = await observe(list + control);
      assert.equal(sample.partial, false);
    }
  });

  it('keeps hidden credentials out of ambiguous and sortable headers, key/value rows and cards', async () => {
    const result = await observe(
      '<table><thead hidden><tr><th>Password</th></tr></thead><tbody><tr><td>omit-1</td></tr></tbody></table>' +
        '<div role="grid"><div role="rowgroup" aria-hidden="true"><div role="row"><b role="columnheader">Token</b></div></div>' +
        '<div role="row"><div role="cell">omit-2</div></div></div>' +
        '<table><tr><td>API key</td><td>omit-3</td></tr></table>' +
        '<table><tr><td>Nom</td><td>Mot de passe</td></tr><tr><td>Al</td><td>omit-4</td></tr></table>' +
        '<table><tr><th><button>Nom</button></th><th><button>Secret</button></th>' +
        '<th><span hidden>Password</span></th><th data-column="accessToken">Auth</th></tr>' +
        '<tr><td>Sonia</td><td>omit-5</td><td>omit-6</td><td>omit-7</td></tr></table>' +
        '<article><b data-column="apiKey">omit-8</b></article><article data-key="password">omit-9</article>',
    );
    assert.doesNotMatch(JSON.stringify(result), /omit-/);
    assert.deepEqual(
      result.flatMap((s) => s.records),
      [{ Nom: 'Sonia' }],
    );
  });

  it('honors pagers inside navigation, search forms and virtual lists without returning their values', async () => {
    const rows = '<div role="list"><div role="listitem">Model</div></div>';
    const result = await observe(
      '<section>' +
        rows +
        '<nav><a rel="next" href="/records/2">More records</a></nav></section>' +
        '<section><form role="search"><input type="search" value="hidden-filter"></form>' +
        rows +
        '</section>' +
        '<section class="ReactVirtualized__Grid">' +
        rows +
        '</section>' +
        '<section data-virtualized="false">' +
        rows +
        '</section>',
    );
    assert.deepEqual(
      result.map((s) => s.partial),
      [true, true, true, false],
    );
    assert.doesNotMatch(JSON.stringify(result), /hidden-filter|More records/);
  });

  it('identifies separate rows inside layout wrappers and keeps repeated keys distinct', async () => {
    const result = await observe(
      '<article><div class="card" data-id="p1">One</div><div class="card" data-id="p2">Two</div></article>' +
        '<section id="records"><div><span>Three</span></div></section>' +
        '<section id="records"><div><span>Four</span></div></section>',
    );
    assert.deepEqual(
      result.map((s) => s.shape),
      ['collection', 'collection', 'collection'],
    );
    assert.deepEqual(
      result.map((s) => s.records),
      [
        [
          { id: 'p1', __text: 'One' },
          { id: 'p2', __text: 'Two' },
        ],
        [{ __text: 'Three' }],
        [{ __text: 'Four' }],
      ],
    );
  });

  it('pairs inline labels and treats several text nodes as separate fields', async () => {
    const [result] = await observe(
      '<ul>' +
        '<li><strong>Name:</strong><span>Bob</span><b>Email:</b><strong>bob@example.test</strong></li>' +
        '<li>Nom : Ana<br>Ville : Montréal</li>' +
        '<li><span class="email"><b>Email:</b> june@example.test</span></li>' +
        '<li>Chloé <span>Ville : Paris</span></li>' +
        '<li><time>16:30</time> Brooklyn</li></ul>',
    );
    assert.deepEqual(result.records, [
      { Name: 'Bob', Email: 'bob@example.test' },
      { Nom: 'Ana', Ville: 'Montréal' },
      { Email: 'june@example.test' },
      { __text: 'Chloé', Ville: 'Paris' },
      { __text: '16:30 Brooklyn' },
    ]);
  });

  it('excludes confirmation copy and rows whose data attributes signal an optimistic write', async () => {
    const [result] = await observe(
      '<ul>' +
        '<li>Client ajouté : Alex</li><li>Contact added: Alex</li><li>Votre fiche a été enregistrée</li>' +
        '<li aria-busy="true">Waiting</li><li data-optimistic="true">Waiting</li>' +
        '<li data-pending>Waiting</li><li data-status="saving">Waiting</li>' +
        '<li data-pending="false">Actual</li></ul>',
    );
    assert.deepEqual(result.records, [{ __text: 'Actual' }]);
    assert.equal(result.partial, true);
  });

  it('reads grid cells inside presentation wrappers without crossing another row', async () => {
    const [result] = await observe(
      '<div role="table"><div role="row"><div role="presentation">' +
        '<span role="columnheader">Prénom</span><span role="columnheader">Ville</span></div></div>' +
        '<div role="row"><span><i role="cell">Noé</i></span><span><i role="cell">Nîmes</i></span></div></div>',
    );
    assert.deepEqual(result.records, [{ Prénom: 'Noé', Ville: 'Nîmes' }]);
  });

  it('never joins separate cards or an embedded table into their common visual parent', async () => {
    const cards =
      '<div><article data-id="a">Record One</article></div><div><article data-id="b">Record Two</article></div>';
    for (const markup of [
      '<article><section><div>' + cards + '</div></section></article>',
      '<section data-id="wrapper">' + cards + '</section>',
      '<ul><li data-id="wrapper">' + cards + '</li></ul>',
      '<div id="records"><div><div>' + cards + '</div></div></div>',
    ]) {
      const result = await observe(markup);
      assert.equal(result.length, 1);
      assert.equal(result[0].shape, 'collection');
      assert.deepEqual(result[0].records, [
        { id: 'a', __text: 'Record One' },
        { id: 'b', __text: 'Record Two' },
      ]);
    }
    const result = await observe(
      '<table><tr><td>Account</td><td><table><tr><td>Order one</td></tr>' +
        '<tr><td>Order two</td></tr></table></td></tr></table>',
    );
    assert.deepEqual(
      result.map((s) => s.records),
      [[{ __text: 'Account' }], [{ __text: 'Order one' }, { __text: 'Order two' }]],
    );
  });

  it('keeps an identified parent and the nested child list in distinct samples', async () => {
    const result = await observe(
      '<article data-id="user-1"><h3>Owner</h3><ul>' +
        '<li><a href="/orders/41">First</a></li><li><a href="/orders/42">Second</a></li></ul></article>',
    );
    assert.deepEqual(
      result.map((s) => s.shape),
      ['detail', 'collection'],
    );
    assert.deepEqual(result[0].records, [{ id: 'user-1', __text: 'Owner' }]);
    assert.deepEqual(result[1].records, [
      { id: '41', __text: 'First' },
      { id: '42', __text: 'Second' },
    ]);
  });

  it('does not read transparent, displaced or collapsed text but allows a visible descendant', async () => {
    const [result] = await observe(
      '<ul><li>Visible</li>' +
        '<li style="color:transparent">Omit <b style="color:black">Visible again</b></li>' +
        '<li style="transform:scale(0)">Omit</li><li style="font-size:0">Omit</li>' +
        '<li style="text-indent:-9000px">Omit</li><li style="-webkit-text-fill-color:transparent">Omit</li></ul>',
    );
    assert.deepEqual(result.records, [{ __text: 'Visible' }, { __text: 'Visible again' }]);
    assert.equal(result.partial, true);
  });

  it('keeps stable keys when another table appears before a named section', async () => {
    const people =
      '<section id="people"><div><table><tr><td>Nom</td><td>Ville</td></tr>' +
      '<tr><td>Suzie</td><td>Bruxelles</td></tr></table></div></section>';
    const [before] = await observe(people);
    const result = await observe(
      '<section id="orders"><table><tr><td>Order</td></tr></table></section>' + people,
    );
    assert.equal(result[1].key, before.key);
    assert.deepEqual(result[1].records, [{ Nom: 'Suzie', Ville: 'Bruxelles' }]);
  });

  it('uses explicit references and field-like class suffixes without importing hidden labels', async () => {
    const [result] = await observe(
      '<p id="address-label">Email</p><p id="auth-label">API key</p><ul>' +
        '<li><b class="contact-name">Sara</b><span aria-labelledby="address-label">sara@example.test</span></li>' +
        '<li><b aria-labelledby="auth-label">Omit</b></li><li data-private>Omit</li>' +
        '<li><span><a href="/accounts">Home</a></span><span hidden>Omit</span></li></ul>',
    );
    assert.deepEqual(result.records, [{ name: 'Sara', Email: 'sara@example.test' }]);
    assert.equal(result.partial, true);
  });

  it('preserves safe columns alongside protected values and skips transient messages', async () => {
    const result = await observe(
      '<table><tr><th>Nom</th><th>Token</th><th>Message</th></tr>' +
        '<tr data-id="1"><td>Zoé</td><td>Bearer abcdefghijk</td><td>Added Zoé</td></tr></table>' +
        '<ul><li>Création réussie : Alain</li><li>Added Zoé</li><li>Updated account</li></ul>',
    );
    assert.deepEqual(
      result.flatMap((s) => s.records),
      [{ id: '1', Nom: 'Zoé' }],
    );
  });

  it('does not mistake rows with identities for alternate key/value tables', async () => {
    const [result] = await observe(
      '<table><tr data-id="1"><th scope="row">Carla</th><td>Nice</td></tr>' +
        '<tr data-id="2"><th scope="row">Jo</th><td>Toulon</td></tr></table>',
    );
    assert.equal(result.shape, 'collection');
    assert.deepEqual(result.records, [
      { id: '1', __text: 'Carla Nice' },
      { id: '2', __text: 'Jo Toulon' },
    ]);
  });

  it('rejects ephemeral snapshots, custom controls and numbered navigation links', async () => {
    const result = await observe(
      '<div class="submitted-values"><article>submitted</article></div>' +
        '<div aria-live="assertive"><ul><li>pending</li></ul></div>' +
        '<ul><li><label>Editable<input value="local"></label></li>' +
        '<li><span role="checkbox">Selected</span></li><li><a href="/page/2">Next</a></li></ul>' +
        '<div role="grid"><div hidden><div role="row"><span role="columnheader">API key</span></div></div>' +
        '<div role="row"><span role="gridcell">Omit</span></div></div>',
    );
    assert.deepEqual(
      result.flatMap((s) => s.records),
      [],
    );
  });

  it('does not assign identities from a foreign document base or conflicting data attributes', async () => {
    const [result] = await observe(
      '<base href="https://outside.invalid/"><ul>' +
        '<li>One <a href="/records/28">Details</a></li>' +
        '<li data-id="11" data-row-id="12">Two</li>' +
        '<li data-id="new">Three</li></ul>',
    );
    assert.deepEqual(result.records, [{ __text: 'One' }, { __text: 'Two' }, { __text: 'Three' }]);
  });

  it('refuses malformed headers before assigning anonymous values', async () => {
    const result = await observe(
      '<table><tr><th colspan="999999">Public</th><th>Password</th></tr>' +
        '<tr><td>Example</td><td>Omit</td></tr></table>',
    );
    assert.deepEqual(result, []);
  });

  it('recognizes partial SPA routes, offset paths and pager controls outside a table section', async () => {
    const rows = '<section><table><tr><td>Entry</td></tr></table></section>';
    for (const path of ['/records#/users?page=3', '/records/page/4', '/records/offset-15']) {
      const [result] = await observe(rows, path);
      assert.equal(result.partial, true);
    }
    const [result] = await observe('<main>' + rows + '<button data-page="2">2</button></main>');
    assert.equal(result.partial, true);
    const [hidden] = await observe('<section id="records"><div>Entry</div><div hidden>Other</div></section>');
    assert.equal(hidden.partial, true);
  });

  it('keeps the evidence budget bounded across many unrelated collections', async () => {
    const groups = await observe('<ul><li>Entry</li></ul>'.repeat(40));
    assert.equal(groups.length, 24);
    assert.ok(groups.every((group) => group.partial));
    const data = await observe('<ul>' + ('<li>' + 'x'.repeat(1000) + '</li>').repeat(230) + '</ul>');
    assert.ok(data[0].records.length < 200);
    assert.equal(data[0].partial, true);
  });

  it('caps large groups and marks incomplete data rather than inventing full counts', async () => {
    const [sample] = await observe(
      '<ul>' +
        Array.from({ length: 451 }, (_, i) => '<li data-id="' + i + '">Person ' + i + '</li>').join('') +
        '</ul>',
    );
    assert.equal(sample.partial, true);
    assert.equal(sample.records.length, 250);
    const [clipped] = await observe('<ol><li>Valid</li><li>' + 'A'.repeat(8192) + '</li></ol>');
    assert.equal(clipped.partial, true);
    assert.deepEqual(clipped.records, [{ __text: 'Valid' }]);
  });

  it('does not accept adversarial field names as object structure', async () => {
    const [sample] = await observe(
      '<table><tr><th>__proto__</th><th>constructor</th><th>prototype</th><th>City</th></tr>' +
        '<tr><td>value1</td><td>value2</td><td>value3</td><td>Lille</td></tr></table>',
    );
    const row = sample.records[0];
    assert.equal(row.City, 'Lille');
    for (const key of ['__proto__', 'constructor', 'prototype']) assert.equal(Object.hasOwn(row, key), false);
  });
});
