import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { optionsFor } from '../../src/core/rules';
import { audit } from '../../src/runner/run';
import { local, basicForm, html, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

const modes = {
  keep: '',
  cleared: 'localStorage.removeItem("items")',
  altered: 'localStorage.setItem("items",JSON.stringify([{...stored[0],city:"Tours"}]))',
  copied: 'localStorage.setItem("items",JSON.stringify([...stored,{...stored[0],id:45}]))',
  replaced: 'localStorage.setItem("items",JSON.stringify([{...stored[0],id:43}]))',
};
for (const [mode, onExit] of Object.entries(modes)) {
  test('leaving the form is a real test of browser storage · ' + mode, async (t) => {
    const app = await local((_req, res, url) => {
      if (url.pathname !== '/') return;
      return html(
        res,
        basicForm(
          'let stored=[]; addEventListener("pagehide",()=>{if(stored.length){' +
            onExit +
            '}});' +
            submitJS('stored=[{id:44,...row}];localStorage.setItem("items",JSON.stringify(stored));'),
        ),
      );
    });
    t.after(() => app.close());
    const run = await audit(
      browser,
      optionsFor(app.origin, { gestures: ['click'], repetitions: 1, observationMs: 920, settleMs: 200 }),
    );
    const trial = run.results[0].trials[0];
    const desc = JSON.stringify(trial);
    assert.equal(trial.signals.writes, 0);
    assert.equal(app.requests.filter((r) => r.method === 'POST').length, 0);
    assert.equal(trial.evidence.level, 'local-storage', desc);
    assert.equal(
      trial.outcome,
      mode === 'keep'
        ? 'confirmed'
        : mode === 'altered'
          ? 'wrong-value'
          : mode === 'copied'
            ? 'duplicate'
            : 'observed',
      desc,
    );
    assert.equal(
      trial.afterExit,
      mode === 'keep' ? 'verified' : mode === 'cleared' ? 'unavailable' : 'changed',
      desc,
    );
  });
}
test('a committed IndexedDB transaction is still readable after the form closes', async (t) => {
  const app = await local((_req, res, url) => {
    if (url.pathname !== '/') return;
    return html(
      res,
      basicForm(
        submitJS(
          'const open=indexedDB.open("shop",1);' +
            'open.onupgradeneeded=()=>open.result.createObjectStore("products",{keyPath:"id"});' +
            'open.onsuccess=()=>{const db=open.result;const tx=db.transaction("products","readwrite");' +
            'tx.objectStore("products").add({id:1,...row});tx.oncomplete=()=>db.close()};',
        ),
      ),
    );
  });
  t.after(() => app.close());
  const result = await audit(
    browser,
    optionsFor(app.origin, { gestures: ['click'], repetitions: 1, observationMs: 1100, settleMs: 220 }),
  );
  const trial = result.results[0].trials[0];
  assert.equal(trial.evidence.level, 'indexed-db', JSON.stringify(trial));
  assert.equal(trial.outcome, 'confirmed', JSON.stringify(trial));
  assert.equal(trial.afterExit, 'verified');
});
test('a session value or optimistic mirror cannot establish server persistence on exit', async (t) => {
  for (const storage of ['sessionStorage', 'localStorage']) {
    const app = await local((req, res, url) => {
      if (url.pathname === '/')
        return html(
          res,
          basicForm(
            submitJS(
              storage +
                '.setItem("items",JSON.stringify([{id:32,...row}]));' +
                (storage === 'localStorage'
                  ? 'await fetch("/items",{method:"POST",body:JSON.stringify(row)});'
                  : ''),
            ),
          ),
        );
      if (url.pathname === '/items' && req.method === 'POST') {
        res.writeHead(204);
        res.end();
      }
    });
    t.after(() => app.close());
    const trial = (
      await audit(
        browser,
        optionsFor(app.origin, { gestures: ['click'], repetitions: 1, observationMs: 920, settleMs: 200 }),
      )
    ).results[0].trials[0];
    assert.equal(trial.outcome, 'observed', JSON.stringify(trial));
    assert.equal(trial.afterExit, undefined);
  }
});
