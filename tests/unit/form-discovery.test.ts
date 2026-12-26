import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import {
  discoverForm,
  fillForm,
  submitForm,
  type FormOptions,
  type FormPlan,
  type Gesture,
} from '../../src/form';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
const token = 'bm27tq62ac';
const setup = async (html: string, fn: (page: Page) => Promise<void>) => {
  const page = await browser.newPage();
  try {
    await page.context().setOffline(true);
    page.setDefaultTimeout(3000);
    await page.setContent('<!DOCTYPE html><meta charset="utf-8">' + html);
    await page.evaluate(() => {
      const events: string[] = [];
      const data: Record<string, string>[] = [];
      Object.assign(window, { events, data });
      document.addEventListener('submit', (e) => {
        e.preventDefault();
        data.push(Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>);
      });
      for (const name of ['focusin', 'keydown', 'click', 'input', 'change', 'submit', 'invalid']) {
        document.addEventListener(
          name,
          (e) =>
            events.push(name + ':' + ((e.target as HTMLInputElement).name || (e.target as Element).localName)),
          true,
        );
      }
    });
    await fn(page);
  } finally {
    await page.close();
  }
};
const planFor = async (page: Page, extra: Partial<FormOptions> = {}): Promise<FormPlan> => {
  const found = await discoverForm(page, { token, ...extra });
  assert.equal(found.ok, true, found.ok ? '' : found.reason);
  return found.plan;
};
const seen = async (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { events: string[]; data: Record<string, string>[] };
    return { events: w.events, data: w.data };
  });
const run = async (plan: FormPlan, gesture: Gesture) => {
  assert.deepEqual(await fillForm(plan, gesture), { ok: true });
  assert.deepEqual(await submitForm(plan, gesture), { ok: true });
};
const french =
  '<form><label>Nom complet<input name="person" required></label><input name="adresse_mail" aria-label="Courriel" type="email" required><label for="place">Ville</label><input id="place" name="town"><button type="submit">Ajouter</button></form>';
test('a book form identifies scalar fields without treating related contacts as their author', async () => {
  for (const names of [
    ['titre', 'auteur', 'editeur'],
    ['title', 'author', 'publisher'],
  ]) {
    const fields = [...names, 'author.email', 'publisherCity', 'authorId'];
    await setup(
      '<form>' +
        fields
          .map((name) => '<label>' + name + '<input type="text" name="' + name + '" required></label>')
          .join('') +
        '<button type="submit">Add book</button></form>',
      async (page) => {
        const plan = await planFor(page);
        assert.deepEqual(
          plan.fields.map((f) => f.kind),
          ['title', 'author', 'publisher', 'email', 'city', 'text'],
        );
        assert.ok(plan.fields[1].aliases.includes('auteur') && plan.fields[2].aliases.includes('publisher'));
        assert.ok(plan.fields[1].value !== plan.fields[2].value);
      },
    );
  }
});

test('discovery is passive and aliases cover labels, aria and schema names', async () => {
  await setup(french, async (p) => {
    const plan = await planFor(p);
    assert.equal(plan.editing, false);
    assert.deepEqual(
      plan.fields.map((f) => f.kind),
      ['name', 'email', 'city'],
    );
    assert.equal(plan.enterIndex, 2);
    assert.equal(plan.typeIndex, 1);
    assert(plan.fields[0].aliases.includes('Nom complet'));
    assert(plan.fields[1].aliases.includes('adresse_mail'));
    assert(plan.fields[1].aliases.includes('Courriel'));
    assert(plan.fields[2].aliases.includes('Ville'));
    assert(plan.fields[1].value.includes(token));
    assert.deepEqual(
      plan.fields.map((f) => f.distinctive),
      [true, true, false],
    );
    assert.deepEqual(await seen(p), { events: [], data: [] });
    assert.deepEqual(
      await p.locator('input').evaluateAll((nodes) => nodes.map((n) => (n as HTMLInputElement).value)),
      ['', '', ''],
    );
  });
});
test('typing covers every text input and no gesture submits during fill', async () => {
  for (const gesture of ['click', 'type', 'enter-field', 'enter-button'] as const) {
    await setup(french, async (p) => {
      const plan = await planFor(p);
      assert.deepEqual(await fillForm(plan, gesture), { ok: true });
      assert.equal((await seen(p)).data.length, 0);
      assert.equal(await p.evaluate(() => document.activeElement?.id), 'place');
      assert.deepEqual(await submitForm(plan, gesture), { ok: true });
      const { data, events } = await seen(p);
      assert.deepEqual(data, [
        { person: plan.fields[0].value, adresse_mail: plan.fields[1].value, town: plan.fields[2].value },
      ]);
      assert.equal(
        events.filter((x) => x === 'input:adresse_mail').length,
        gesture === 'type' ? plan.fields[1].value.length : 1,
      );
      assert.equal(
        events.filter((x) => x === 'input:person').length,
        gesture === 'type' ? plan.fields[0].value.length : 1,
      );
      assert.equal(
        events.filter((x) => x === 'keydown:town').length,
        gesture === 'type' ? plan.fields[2].value.length : gesture === 'enter-field' ? 1 : 0,
      );
      assert.equal(events.includes('keydown:button'), gesture === 'enter-button');
      assert.deepEqual(await submitForm(plan, gesture), { ok: false, reason: 'changed-form' });
      assert.deepEqual(await fillForm(plan, gesture), { ok: false, reason: 'changed-form' });
      assert.equal((await seen(p)).data.length, 1);
    });
  }
});
test('supports label, placeholders, native constraints, choice display labels and non-Latin copy', async () => {
  await setup(
    '<form><h2>Ajouter un dossier</h2><input name="firstName" required pattern="[A-Za-z]{4,16}"><input name="reference" pattern="[0-9]{5}" minlength="5" maxlength="5" required>' +
      '<input type="date" min="2033-04-01" max="2033-04-03" required name="arrival"><input type="number" min="17" max="19" step=".5" required name="n">' +
      '<label>Destination<select name="destination" required><option value="">Choisir</option><option value="a" disabled>Autre</option><option value="mtl">Montréal</option></select></label>' +
      '<textarea name="notes" required></textarea><input type="submit" value="保存"></form>',
    async (p) => {
      const plan = await planFor(p);
      assert.deepEqual(
        plan.fields.map((f) => f.kind),
        ['first', 'text', 'date', 'number', 'choice', 'note'],
      );
      assert.match(plan.fields[0].value, /^[a-zA-Z]{4,16}$/);
      assert.match(plan.fields[1].value, /^\d{5}$/);
      assert.equal(plan.fields[2].value, '2033-04-01');
      assert.deepEqual(plan.fields[4].displayValues, ['Montréal']);
      assert.equal(plan.fields[4].canPressEnter, false);
      assert.equal(plan.fields[5].canPressEnter, false);
      await run(plan, 'click');
      const { data } = await seen(p);
      assert.equal(data[0].destination, 'mtl');
      assert.equal(data[0].firstName, plan.fields[0].value);
      assert.equal(data[0].notes, plan.fields[5].value);
    },
  );
});
test('counts successful defaults outside the plan without editing or reading form data', async () => {
  await setup(
    '<form><input name="title"><input name="quantity" type="number" required value="9">' +
      '<input name="start" type="date" required value="2031-03-19">' +
      '<input name="featured" type="checkbox" checked required><input name="optional" type="checkbox">' +
      '<input type=hidden name="nonce" value="internal"><input readonly value="Display only">' +
      '<input name="blocked" disabled type=number value="5"><input type=number value="2">' +
      '<input name="email" type=email><input name="confirmEmail" type=email>' +
      '<button>Save</button></form>',
    async (p) => {
      await p.evaluate(() =>
        document.querySelector('form')!.addEventListener('formdata', () => {
          (window as unknown as { events: string[] }).events.push('formdata');
        }),
      );
      const plan = await planFor(p);
      assert.equal(plan.editing, false);
      assert.equal(plan.unchecked, 3);
      assert.deepEqual(
        plan.fields.map((f) => f.kind),
        ['title', 'email', 'email'],
      );
      assert.equal(plan.fields[2].confirmation, true);
      assert.deepEqual((await seen(p)).events, []);
      await run(plan, 'click');
      assert.equal(plan.unchecked, 3);
      const { events, data } = await seen(p);
      assert.equal(events.filter((x) => x === 'formdata').length, 1);
      assert.equal(
        events.filter((x) => /^(input|change):(quantity|start|featured|optional)$/.test(x)).length,
        0,
      );
      assert.equal(data[0].quantity, '9');
      assert.equal(data[0].start, '2031-03-19');
      assert.equal(data[0].featured, 'on');
      assert.equal('optional' in data[0], false);
    },
  );
});
test('an app-supplied numeric default is counted again immediately before submission', async () => {
  await setup(
    '<form><input name="item"><input name="qty" readonly type="number">' +
      '<input name="sequence" aria-disabled="true" type="number" value="3"><button>Save</button></form>',
    async (p) => {
      const plan = await planFor(p);
      assert.equal(plan.unchecked, 1);
      assert.equal((await fillForm(plan, 'click')).ok, true);
      await p.locator('[name=qty]').evaluate((el) => {
        (el as HTMLInputElement).value = '12';
      });
      assert.equal((await submitForm(plan, 'click')).ok, true);
      assert.equal(plan.unchecked, 2);
      assert.equal((await seen(p)).data[0].qty, '12');
      assert.equal((await seen(p)).data[0].sequence, '3');
    },
  );
});
test('a disabled prompt can become a creation button after an inline hint shifts labels', async () => {
  await setup(
    '<form><label>Title <input name="title"></label><label>City <input name="city"></label>' +
      '<textarea name="notes"></textarea><button disabled>Complete fields</button></form>',
    async (p) => {
      await p.evaluate(() => {
        const title = document.querySelector<HTMLInputElement>('[name=title]')!;
        title.addEventListener(
          'input',
          () => title.parentElement!.insertAdjacentHTML('afterend', '<label>Looks good</label>'),
          { once: true },
        );
        document.querySelector<HTMLTextAreaElement>('textarea')!.oninput = () => {
          const button = document.querySelector('button')!;
          button.disabled = false;
          button.textContent = 'Create item';
        };
      });
      const plan = await planFor(p);
      await run(plan, 'type');
      const { data, events } = await seen(p);
      assert.equal(data.length, 1);
      assert.equal(data[0].city, plan.fields[1].value);
      for (const [i, name] of ['title', 'city', 'notes'].entries())
        assert.equal(events.filter((x) => x === 'input:' + name).length, plan.fields[i].value.length);
    },
  );
});
test('uses canonical native time values and a scalar choice from a multiple select', async () => {
  await setup(
    '<form><input name="title"><input type=time name="slot" required>' +
      '<input name="start" type=datetime-local min="2031-01-01T09:00:00" max="2031-01-02T09:00:00" required>' +
      '<input name="end" type=datetime-local step="1" min="2031-01-02T09:12:21" required>' +
      '<select multiple name="section" required><option value="1">One</option></select><button>Save</button></form>',
    async (page) => {
      const plan = await planFor(page);
      assert.equal(plan.unchecked, 0);
      assert.deepEqual(
        plan.fields.slice(1).map((f) => f.value),
        ['10:00', '2031-01-01T09:00', '2031-01-02T09:12:21', '1'],
      );
      await run(plan, 'click');
      assert.deepEqual((await seen(page)).data, [
        {
          title: plan.fields[0].value,
          slot: '10:00',
          start: '2031-01-01T09:00',
          end: '2031-01-02T09:12:21',
          section: '1',
        },
      ]);
    },
  );
});
test('distinguishes two forms and an unrelated search, honors explicit selectors', async () => {
  const a = '<form id="search"><input name="q" type="search"><button>Rechercher</button></form>';
  const b = '<form id="save"><input name="task"><button id="yes">Save</button></form>';
  const c = '<form id="add"><input name="entity"><button>Add</button></form>';
  await setup(a + b, async (p) => {
    const target = await planFor(p);
    assert.equal(await target.scope.getAttribute('id'), 'save');
    assert.equal(target.fields[0].kind, 'title');
    await run(target, 'click');
    assert.equal(await p.locator('#search input').inputValue(), '');
  });
  await setup(a + b + c, async (p) => {
    assert.deepEqual(await discoverForm(p, { token }), { ok: false, reason: 'multiple-forms' });
    assert.deepEqual(await discoverForm(p, { token, form: 'form' }), { ok: false, reason: 'multiple-forms' });
    assert.equal(await (await planFor(p, { index: 3 })).scope.getAttribute('id'), 'add');
    assert.equal(await (await planFor(p, { submit: '#yes' })).scope.getAttribute('id'), 'save');
    assert.equal(await (await planFor(p, { form: '#add' })).scope.getAttribute('id'), 'add');
    assert.deepEqual((await seen(p)).events, []);
  });
});
test('fixed-width product references and numeric modes use reproducible synthetic values', async () => {
  await setup(
    '<form><input required name="sku" pattern="SKU-[A-Z]{2}-\\d{6}">' +
      '<input required inputmode="numeric" name="ref" pattern="[0-9]{3}-[0-9]{2}">' +
      '<button>Save</button></form>',
    async (page) => {
      const plan = await planFor(page);
      assert.match(plan.fields[0].value, /^SKU-[A-Z]{2}-\d{6}$/);
      assert.match(plan.fields[1].value, /^\d{3}-\d{2}$/);
      assert.equal(plan.fields[0].distinctive, true);
      assert.equal(plan.fields[1].distinctive, false);
      const again = await planFor(page);
      const other = await planFor(page, { token: 'z8q45yr4jq' });
      assert.equal(again.fields[0].value, plan.fields[0].value);
      assert.notEqual(other.fields[0].value, plan.fields[0].value);
      await run(plan, 'type');
      assert.deepEqual((await seen(page)).data, [{ sku: plan.fields[0].value, ref: plan.fields[1].value }]);
    },
  );
});
test('distinct email columns keep their own markers and confirmation repeats the nearest match', async () => {
  await setup(
    '<form><input type=email required name="email">' +
      '<input type=email required name="backupEmail">' +
      '<input type=email required name="confirmBackupEmail" maxlength="18"><button>Add</button></form>',
    async (page) => {
      const plan = await planFor(page);
      const [first, backup, repeat] = plan.fields;
      assert.notEqual(first.value, backup.value);
      assert.equal(backup.value, repeat.value);
      assert.equal(first.confirmation, undefined);
      assert.equal(backup.confirmation, undefined);
      assert.equal(repeat.confirmation, true);
      assert.ok(backup.value.length <= 18);
      assert.ok(plan.fields.every((field) => field.value.includes(token)));
      await run(plan, 'click');
      assert.deepEqual((await seen(page)).data, [
        {
          email: first.value,
          backupEmail: backup.value,
          confirmBackupEmail: backup.value,
        },
      ]);
    },
  );
});
test('external form attribute controls share their native form', async () => {
  await setup(
    '<form id="a"><input name="task"></form><input type="email" name="mail" form="a"><button form="a">Créer</button>',
    async (p) => {
      const plan = await planFor(p);
      assert.equal(plan.enterIndex, 1);
      await run(plan, 'enter-field');
      assert.equal((await seen(p)).data[0].mail, plan.fields[1].value);
    },
  );
});
test('keeps the selected create form when another form contains existing values', async () => {
  const body =
    '<form id="new"><input name="task"><button>Add</button></form>' +
    '<form id="edit"><input name="task" value="existing"><button>Edit</button></form>';
  await setup(body, async (page) => {
    const plan = await planFor(page);
    assert.equal(await plan.scope.getAttribute('id'), 'new');
    await run(plan, 'click');
    assert.equal(await page.locator('#edit input').inputValue(), 'existing');
    assert.equal((await seen(page)).data.length, 1);
  });
});
test('ignores search fields, respects nonempty select defaults, and waits for validation', async () => {
  await setup(
    '<form><input id="f1" placeholder="Adresse e-mail"><div style="height:150vh"></div>' +
      '<input type="search" placeholder="Search" id="filter">' +
      '<select name="priority"><option>Low</option><option selected>Normal</option></select>' +
      '<input required name="name"><button disabled>Save</button></form><style>button:disabled{pointer-events:none}</style>',
    async (page) => {
      await page.evaluate(() => {
        document.querySelector<HTMLInputElement>('[name=name]')!.oninput = () => {
          setTimeout(() => {
            document.querySelector('button')!.disabled = false;
          }, 180);
        };
      });
      const plan = await planFor(page);
      assert.deepEqual(
        plan.fields.map((f) => f.kind),
        ['email', 'choice', 'name'],
      );
      await run(plan, 'click');
      assert.equal((await seen(page)).data[0].priority, 'Normal');
      assert.equal(await page.locator('#filter').inputValue(), '');
    },
  );
});
test('non-form panel supports an explicit primary action but no implicit Enter', async () => {
  for (const role of ['', ' role="form"']) {
    await setup(
      '<section' +
        role +
        '><label>Task<input name="task"></label><button type="button">Save</button></section>',
      async (p) => {
        const plan = await planFor(p);
        assert.equal(plan.enterIndex, null);
        assert.deepEqual(await fillForm(plan, 'enter-field'), { ok: false, reason: 'ambiguous-gesture' });
        assert.deepEqual((await seen(p)).events, []);
        await run(plan, 'click');
        assert.equal((await seen(p)).events.filter((x) => x === 'click:button').length, 1);
      },
    );
  }
});
test('custom elements with an open shadow root can be filled', async () => {
  await setup(
    '<form><x-field name="title"></x-field><button>Créer</button></form><script>document.querySelector("x-field").attachShadow({mode:"open"}).innerHTML=\'<label>Titre<input></label>\';</script>',
    async (p) => {
      const plan = await planFor(p);
      assert.equal(plan.fields[0].kind, 'title');
      assert.equal(await plan.fields[0].locator.count(), 1);
      assert.deepEqual(await fillForm(plan, 'click'), { ok: true });
      assert.equal(await plan.fields[0].locator.inputValue(), plan.fields[0].value);
    },
  );
});
test('a long table of row actions does not obscure the only creation form', async () => {
  const row = '<tr><td><form><input type=hidden name="id" value="7"><button>Delete</button></form></td></tr>';
  await setup(
    '<table>' + row.repeat(320) + '</table><form><input name="title"><button>Add</button></form>',
    async (p) => {
      const plan = await planFor(p);
      await run(plan, 'click');
      assert.deepEqual((await seen(p)).data, [{ title: plan.fields[0].value }]);
    },
  );
});
test('unwrapped panels ignore input accessories and preserve a checked radio', async () => {
  await setup(
    '<section><div><input name="title"><button type="button" aria-label="Clear">×</button></div>' +
      '<label><input type="radio" name="format" value="t" required>Text</label>' +
      '<label><input type="radio" name="format" value="p" checked>Paper</label>' +
      '<button type="button">Save</button></section>',
    async (p) => {
      const plan = await planFor(p);
      assert.equal(await plan.button.innerText(), 'Save');
      assert.deepEqual(
        plan.fields.map((f) => f.kind),
        ['title', 'choice'],
      );
      assert.equal(plan.fields[1].value, 'p');
      assert.deepEqual(plan.fields[1].displayValues, ['Paper']);
      await run(plan, 'click');
      assert.equal(await p.locator('[value=p]').isChecked(), true);
      assert.equal((await seen(p)).events.filter((x) => x === 'click:button').length, 1);
    },
  );
});
test('Fluent UI rc.21 duplicates field Enter, rc.22 submits exactly once', async () => {
  // The same keystroke is sent once. A real double submission must be left
  // observable to the persistence checker, never deduplicated by our driver.
  for (const release of ['fluent-avant', 'fluent-apres']) {
    for (const gesture of ['click', 'type', 'enter-field', 'enter-button'] as const) {
      await setup(
        '<form><fluent-text-input name="name"></fluent-text-input><button>Ajouter</button></form>',
        async (p) => {
          await p.addScriptTag({
            type: 'module',
            path: resolve('node_modules', release, 'dist/web-components-all.js'),
          });
          await p.locator('fluent-text-input input').waitFor();
          const plan = await planFor(p);
          assert.equal(plan.fields[0].kind, 'name');
          await run(plan, gesture);
          const count = release === 'fluent-avant' && gesture === 'enter-field' ? 2 : 1;
          const { data } = await seen(p);
          assert.deepEqual(
            data,
            Array.from({ length: count }, () => ({ name: plan.fields[0].value })),
            release + ' ' + gesture,
          );
        },
      );
    }
  }
});
test('entity qualifiers do not turn a location or website into a company name', async () => {
  await setup(
    '<form><input name="company.city"><input name="companyAddress"><input name="organization[website]"><input name="companyName"><button>Ajouter</button></form>',
    async (p) => {
      const plan = await planFor(p);
      assert.deepEqual(
        plan.fields.map((f) => f.kind),
        ['city', 'address', 'url', 'company'],
      );
      assert.ok(plan.fields[0].aliases.includes('company.city'));
    },
  );
});
test('an explicit phone template preserves a prefix, while contact examples are never copied', async () => {
  for (const [mask, expected, strong] of [
    ['27 XX XX XX', /^27\d{6}$/, false],
    ['+44 ____ ______', /^\+44\d{10}$/, true],
    ['04 01 02 03 04', /^06\d{8}$/, true],
  ] as const) {
    await setup(
      '<form><input name="phone" type="tel" placeholder="' + mask + '"><button>Ajouter</button></form>',
      async (p) => {
        const plan = await planFor(p);
        const field = plan.fields[0];
        assert.match(field.value, expected);
        assert.equal(field.distinctive, strong);
      },
    );
  }
});
test('a fixed-width phone requirement is checked by the browser', async () => {
  await setup(
    '<form><input type="tel" name="phone" required pattern="\\+999[0-9]{8}"><button>Ajouter</button></form>',
    async (p) => {
      const plan = await planFor(p);
      assert.match(plan.fields[0].value, /^\+999\d{8}$/);
    },
  );
});
test('minified esbuild bundle can serialize browser-side callbacks', async () => {
  const artifact = await build({
    entryPoints: [resolve('src/form/index.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node22',
    minify: true,
    keepNames: true,
    write: false,
  });
  const mod = { exports: {} as typeof import('../../src/form') };
  new Function('module', artifact.outputFiles[0].text)(mod);
  await setup(french, async (p) => {
    const r = await mod.exports.discoverForm(p, { token });
    assert.equal(r.ok, true);
    assert.equal((await mod.exports.fillForm(r.plan, 'enter-field')).ok, true);
    assert.equal((await mod.exports.submitForm(r.plan, 'enter-field')).ok, true);
    assert.equal((await seen(p)).data.length, 1);
  });
});
