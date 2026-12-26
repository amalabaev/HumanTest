import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { discoverForm, fillForm, submitForm, type FormPlan, type SensitiveDetail } from '../../src/form';

const token = 'hm4v89a7u1';
let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

async function sandbox(body: string, check: (page: Page) => Promise<void>) {
  const page = await browser.newPage();
  try {
    await page.context().setOffline(true);
    await page.setContent('<!doctype html><meta charset="utf-8">' + body);
    await page.evaluate(() => {
      const activity: string[] = [];
      Object.assign(window, { activity });
      for (const event of ['change', 'input', 'click', 'keydown', 'submit', 'invalid'])
        document.addEventListener(
          event,
          (e) => {
            activity.push(
              event + ':' + ((e.target as HTMLInputElement).name || (e.target as Element).localName),
            );
            if (event === 'submit') e.preventDefault();
          },
          true,
        );
    });
    await check(page);
  } finally {
    await page.close();
  }
}
const activity = (page: Page) => page.evaluate(() => (window as unknown as { activity: string[] }).activity);
async function viable(page: Page): Promise<FormPlan> {
  const result = await discoverForm(page, { token });
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  return result.plan;
}
const safe = '<form><input name="name" required><button>Save</button></form>';
test('actions involving credentials, payments, deletion or external navigation are refused even with selectors', async () => {
  const cases: [SensitiveDetail, string][] = [
    ['credentials', '<form><input name="email"><input type="password"><button>Log in</button></form>'],
    ['credentials', '<form><input name="email"><input type="password" hidden><button>Create</button></form>'],
    ['credentials', '<form><input placeholder="API key"><button>Create</button></form>'],
    ['payment', '<form><input name="name"><input name="cvv"><button>Pay</button></form>'],
    ['destructive', '<form><input name="name"><button>Supprimer</button></form>'],
    [
      'destructive',
      '<form><input type="hidden" name="_method" value="DELETE"><input name="name"><button>OK</button></form>',
    ],
    ['account', '<form><input name="email"><button>S’inscrire</button></form>'],
    ['account', '<form><input name="name"><button>Register visitor</button></form>'],
    ['communication', '<form><textarea name="message"></textarea><button>Envoyer</button></form>'],
    ['communication', '<form><input name="name"><button>Create campaign</button></form>'],
    ['communication', '<form><h2>Créer une campagne</h2><input name="name"><button>Ajouter</button></form>'],
    [
      'external-target',
      '<form action="https://outside.example/submit"><input name="name"><button>Save</button></form>',
    ],
    [
      'external-target',
      '<form><input name="name"><button formaction="mailto:nobody@example.com">Save</button></form>',
    ],
    ['external-target', '<form target="_blank"><input name="name"><button>Validate</button></form>'],
    ['payment', '<form><input name="name"><button>Accepter et payer</button></form>'],
    ['payment', '<form><input name="total"><button>Charge card</button></form>'],
    ['consent', '<form><input name="name"><button>Accept terms</button></form>'],
    [
      'destructive',
      '<form><input name="name"><button type="submit" aria-label="Delete">Valider</button></form>',
    ],
    ['payment', '<form><input name="name"><button aria-label="Save">Pay now</button></form>'],
    ['destructive', '<form><input name="name"><button name="action" value="delete">Save</button></form>'],
    [
      'communication',
      '<form><input type="hidden" name="action" value="send"><input name="name"><button>Save</button></form>',
    ],
    [
      'communication',
      '<form><input type="hidden" name="send_email" value="true"><input name="name"><button>Save</button></form>',
    ],
    [
      'communication',
      '<form><input type="checkbox" name="sendConfirmation" checked><input name="name"><button>Save</button></form>',
    ],
    [
      'consent',
      '<form><input name="name"><input type="checkbox" name="consent" checked><button>Save</button></form>',
    ],
    [
      'consent',
      '<form><input name="name"><input type="checkbox" name="consent" required><button>Save</button></form>',
    ],
    [
      'consent',
      '<form><input name="name"><fieldset><legend>Consentement</legend><label><input type="radio" name="x" required>Oui</label><label><input type="radio" name="x">Non</label></fieldset><button>Save</button></form>',
    ],
    [
      'privileged',
      '<form><input name="name"><select><option selected>Admin</option><option>Guest</option></select><button>Save</button></form>',
    ],
    ['destructive', '<form><input name="name"><button type="reset">Save</button></form>'],
  ];
  for (const [detail, body] of cases)
    await sandbox(body, async (page) => {
      for (const options of [{ token }, { token, form: 'form', submit: 'button' }]) {
        const found = await discoverForm(page, options);
        assert.deepEqual(found, { ok: false, reason: 'sensitive-action', detail }, body);
      }
      assert.deepEqual(await activity(page), []);
    });
});
test('edits are visible to planning but never populated automatically', async () => {
  for (const body of [
    '<form><input name="recipient" value="personal"><button>Valider</button></form>',
    '<form><input name="phone"><button>Update</button></form>',
    '<form><input type="hidden" name="_method" value="PATCH"><input name="phone"><button>OK</button></form>',
    '<form><input type="hidden" name="record_id" value="601"><input name="name"><button>Save</button></form>',
  ])
    await sandbox(body, async (page) => {
      const plan = await viable(page);
      assert.equal(plan.editing, true);
      assert.deepEqual(await fillForm(plan, 'click'), {
        ok: false,
        reason: 'sensitive-action',
        detail: 'editing',
      });
      assert.deepEqual(await activity(page), []);
      assert(!JSON.stringify(plan.fields.map(({ locator, ...rest }) => rest)).includes('personal'));
    });
});
test('no consent, upload, data already hidden or disabled are changed', async () => {
  await sandbox(
    '<form>' +
      '<input name="hidden-hint" type="hidden" value="must-stay"><input name="trap" style="opacity:0">' +
      '<input name="subscription" type="checkbox" aria-label="Accepter les conditions marketing">' +
      '<input name="public" type="checkbox" disabled><input type="file" name="attachment">' +
      '<input name="title"><button>Save</button></form>',
    async (page) => {
      const plan = await viable(page);
      assert.equal(plan.fields.length, 1);
      assert.deepEqual(await fillForm(plan, 'click'), { ok: true });
      assert.deepEqual(await activity(page), ['input:title']);
      assert.equal(await page.locator('[name=hidden-hint]').inputValue(), 'must-stay');
      assert.equal(await page.locator('[name=trap]').inputValue(), '');
      assert.equal(await page.locator('[name=subscription]').isChecked(), false);
      assert.equal(await page.locator('[type=file]').inputValue(), '');
    },
  );
  for (const field of [
    '<input type=checkbox name="consent" aria-label="I accept the terms" required>',
    '<input type=file name="attachment" required>',
    '<select name="role" required><option>Administrator</option></select>',
    '<input type=checkbox name="x" required>',
    '<input name="other" type="color" required>',
    '<select name="category" required><option value="">Choose</option></select>',
    '<input name="code" required pattern="AX-00-72-Z">',
  ])
    await sandbox('<form><input name="item">' + field + '<button>Save</button></form>', async (page) => {
      assert.equal((await discoverForm(page, { token })).ok, false, field);
      assert.deepEqual(await activity(page), []);
    });
});
test('refuses ambiguous submit, hidden default actions, implicit suggestions and multiline Enter', async () => {
  await sandbox(
    '<form><input name="item"><button><svg width="30" height="16"></svg></button></form>',
    async (page) => {
      assert.deepEqual(await discoverForm(page, { token }), { ok: false, reason: 'ambiguous-submit' });
      assert.deepEqual(await activity(page), []);
    },
  );
  await sandbox(
    '<form><input name="item"><button>Save</button><button>Save as draft</button></form>',
    async (page) => {
      assert.deepEqual(await discoverForm(page, { token }), { ok: false, reason: 'ambiguous-submit' });
      const selected = await discoverForm(page, { token, submit: 'button:first-of-type' });
      assert.equal(selected.ok, true);
      assert.equal(selected.plan.enterIndex, null);
    },
  );
  for (const body of [
    '<form><input name="item"><button hidden>Disabled</button><button>Save</button></form>',
    '<form><input name="item" role="combobox" aria-expanded="true"><button>Save</button></form>',
    '<form><input name="item" list="a"><datalist id="a"><option>AB</option></datalist><button>Save</button></form>',
    '<form><textarea name="task"></textarea><button>Save</button></form>',
    '<form><input name="task"><button type="button">Save</button></form>',
  ])
    await sandbox(body, async (page) => {
      const plan = await viable(page);
      assert.equal(plan.enterIndex, null, body);
      assert.deepEqual(await fillForm(plan, 'enter-field'), { ok: false, reason: 'ambiguous-gesture' });
      assert.deepEqual(await activity(page), []);
    });
});
test('a change of focus or a suggestion opened after entry cannot lead to implicit submission', async () => {
  for (const mode of ['focus', 'autocomplete', 'popup']) {
    await sandbox(safe, async (page) => {
      const plan = await viable(page);
      assert.deepEqual(await fillForm(plan, 'enter-field'), { ok: true });
      if (mode === 'focus') await page.locator('button').focus();
      else if (mode === 'popup')
        await page.evaluate(() =>
          document.body.insertAdjacentHTML('beforeend', '<div role="listbox"><div role="option">A</div></div>'),
        );
      else await page.locator('input').evaluate((el) => el.setAttribute('aria-expanded', 'true'));
      assert.deepEqual(await submitForm(plan, 'enter-field'), { ok: false, reason: 'ambiguous-gesture' });
      assert.equal(
        (await activity(page)).some((x) => x.startsWith('submit:')),
        false,
      );
    });
  }
});
test('route intents are screened even when no action attribute exists', async () => {
  await sandbox(safe, async (page) => {
    for (const [hash, detail] of [
      ['#/login', 'account'],
      ['#!/items?action=delete', 'destructive'],
      ['#/checkout', 'payment'],
    ] as const) {
      await page.evaluate((value) => {
        location.hash = value;
      }, hash);
      assert.deepEqual(await discoverForm(page, { token }), { ok: false, reason: 'sensitive-action', detail });
    }
    await page.evaluate(() => {
      location.hash = '#/items?mode=%C3%A9diter';
    });
    assert.equal((await viable(page)).editing, true);
    assert.deepEqual(await activity(page), []);
  });
});
test('invisible invalid required controls block submission without validation events', async () => {
  await sandbox(
    '<form><input name="title"><input required hidden name="trap"><button>Save</button></form>',
    async (page) => {
      const plan = await viable(page);
      assert.equal(plan.fields.length, 1);
      assert.deepEqual(await fillForm(plan, 'enter-field'), { ok: true });
      const before = await activity(page);
      assert.deepEqual(await submitForm(plan, 'enter-field'), { ok: false, reason: 'validation-failed' });
      assert.deepEqual(await activity(page), before);
    },
  );
});
test('rechecks targets before any edit and after filling', async () => {
  await sandbox(
    '<form><input name="item"><input id="n" name="notes"><button>Save</button></form>',
    async (page) => {
      const plan = await viable(page);
      await page.evaluate(
        () =>
          (document.querySelector('input')!.oninput = () => {
            (document.querySelector('#n') as HTMLInputElement).name = 'passphrase';
          }),
      );
      assert.deepEqual(await fillForm(plan, 'click'), { ok: false, reason: 'changed-form' });
      assert.equal(await page.locator('#n').inputValue(), '');
    },
  );
  await sandbox(safe, async (page) => {
    const plan = await viable(page);
    await page.locator('input').fill('somebody else');
    const before = await activity(page);
    assert.equal((await fillForm(plan, 'click')).ok, false);
    assert.deepEqual(await activity(page), before);
  });
  for (const mode of ['action', 'validation', 'ambiguous', 'readonly']) {
    await sandbox(safe, async (page) => {
      const plan = await viable(page);
      assert.deepEqual(await fillForm(plan, 'click'), { ok: true });
      await page.evaluate((mode) => {
        const form = document.querySelector('form')!;
        if (mode === 'action') form.action = 'https://elsewhere.example/';
        if (mode === 'validation') document.querySelector('input')!.setCustomValidity('Invalid');
        if (mode === 'ambiguous')
          form.appendChild(document.createElement('button')).textContent = 'Save as draft';
        if (mode === 'readonly') document.querySelector('input')!.readOnly = true;
      }, mode);
      const before = await activity(page);
      const submitted = await submitForm(plan, 'click');
      assert.equal(submitted.ok, false);
      if (mode === 'validation') assert.deepEqual(submitted, { ok: false, reason: 'validation-failed' });
      assert.deepEqual(await activity(page), before);
    });
  }
});
test('one-shot plans reject inconsistent gestures and simultaneous duplicate attempts', async () => {
  await sandbox(safe, async (page) => {
    const plan = await viable(page);
    assert.deepEqual(await submitForm(plan, 'click'), { ok: false, reason: 'changed-form' });
    assert.deepEqual(await fillForm(plan, 'click'), { ok: true });
    assert.deepEqual(await submitForm(plan, 'enter-field'), { ok: false, reason: 'ambiguous-gesture' });
    const results = await Promise.all([submitForm(plan, 'click'), submitForm(plan, 'click')]);
    assert.equal(results.filter((x) => x.ok).length, 1);
    assert.equal((await activity(page)).filter((e) => e.startsWith('submit:')).length, 1);
  });
});
test('a disabled prompt cannot become a destructive, consent, edit or unrelated action', async () => {
  for (const label of ['Delete item', 'Update item', 'Accept terms', 'Pay now', 'Open dashboard']) {
    await sandbox(
      '<form><input name="title"><button disabled>Complete fields</button></form>',
      async (page) => {
        const plan = await viable(page);
        assert.equal((await fillForm(plan, 'click')).ok, true);
        await page.locator('button').evaluate((node, label) => {
          (node as HTMLButtonElement).disabled = false;
          node.textContent = label;
        }, label);
        const before = await activity(page);
        const result = await submitForm(plan, 'click');
        assert.equal(result.ok, false, label);
        assert.deepEqual(await activity(page), before);
      },
    );
  }
});
test('a scalar plan never clears several selected values or grants consent', async () => {
  for (const field of [
    '<select multiple name="section" required><option selected>One</option><option selected>Two</option></select>',
    '<select multiple name="section" required><option value="x">One</option><option value="x">Two</option></select>',
    '<select multiple name="consent" required><option selected>Yes</option></select>',
  ])
    await sandbox('<form><input name="title">' + field + '<button>Create</button></form>', async (page) => {
      const before = await page
        .locator('select')
        .evaluate((node) => Array.from((node as HTMLSelectElement).selectedOptions, (o) => o.value));
      assert.equal((await discoverForm(page, { token })).ok, false);
      assert.deepEqual(await activity(page), []);
      assert.deepEqual(
        await page
          .locator('select')
          .evaluate((node) => Array.from((node as HTMLSelectElement).selectedOptions, (o) => o.value)),
        before,
      );
    });
});
