import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser, type Page, type Response } from 'playwright';
import { startDemo, type Contact, type DemoId } from '../../demo/apps/index';

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
});

type Fixture = { url: string; page: Page; writes: Response[] };
type Gesture = 'clic' | 'frappe' | 'bouton' | 'champ';
type DraftContact = Omit<Contact, 'id'>;

const sample: DraftContact = { nom: 'Joëlle Lenoir', email: 'joelle@example.test', ville: 'Nîmes' };

async function withApp(id: DemoId, exercise: (fixture: Fixture) => Promise<void>) {
  const app = await startDemo(id);
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  try {
    const errors: string[] = [];
    const writes: Response[] = [];
    const page = await context.newPage();
    page.setDefaultTimeout(6_000);
    context.on('request', (req) => {
      if (new URL(req.url()).origin !== new URL(app.url).origin)
        errors.push('Unexpected request outside demo origin');
    });
    context.on('response', (res) => {
      if (res.request().method() === 'POST') writes.push(res);
    });
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(app.url);
    assert.equal(await page.locator('form').count(), 1);
    assert.equal(await page.getByRole('form', { name: /^Nouveau/ }).count(), 1);
    assert.equal(await page.getByRole('button').count(), 1);
    await exercise({ page, writes, url: app.url });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await Promise.all([app.close(), app.close()]);
  }
}

async function collection(url: string): Promise<Contact[]> {
  const response = await fetch(new URL('/api/contacts', url), { cache: 'no-store' });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert(Array.isArray(data));
  return data;
}

async function submit(page: Page, gesture: Gesture, input = sample) {
  const name = page.getByLabel('Nom complet');
  const city = page.getByLabel('Ville');
  const button = page.getByRole('button', { name: 'Ajouter le contact' });
  if (gesture === 'frappe') {
    await name.pressSequentially(input.nom);
  } else await name.fill(input.nom);
  await page.getByLabel('Adresse e-mail').fill(input.email);
  await city.fill(input.ville);
  if (gesture === 'champ') {
    assert(await city.evaluate((el) => document.activeElement === el));
    await page.keyboard.press('Enter');
  } else if (gesture === 'bouton') await button.press('Enter');
  else await button.click();
}

async function confirmed(page: Page) {
  await page.getByText('Contact enregistré.', { exact: true }).waitFor();
  // The user sees a reset form only once all acknowledgements have arrived.
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[name=nom]')?.value === '');
}

async function fits(page: Page) {
  for (const width of [320, 390, 720, 861, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const full = await page.evaluate(() => document.documentElement.scrollWidth);
    assert(full <= width, 'Débordement du contenu à ' + width + ' pixels');
  }
}

for (const id of ['contacts', 'doublon', 'dedoublonne'] as const) {
  test('Carnet JSON · un seul geste varie pour ' + id, async () => {
    await withApp(id, async ({ page, url, writes }) => {
      const existing = await collection(url);
      assert.equal(existing.length, 2);
      await page.getByRole('row', { name: /Lina Morel/ }).waitFor();
      for (const gesture of ['clic', 'frappe', 'bouton', 'champ'] as const) {
        const input = { ...sample, email: 'joelle+' + gesture + '@example.test' };
        const offset = writes.length;
        await submit(page, gesture, input);
        await confirmed(page);
        const sent = writes.slice(offset);
        const twice = gesture === 'champ' && id !== 'contacts';
        assert.equal(sent.length, twice ? 2 : 1, gesture);
        for (const request of sent) assert.deepEqual(request.request().postDataJSON(), input);
        const statuses = twice ? (id === 'doublon' ? [201, 201] : [200, 201]) : [201];
        assert.deepEqual(sent.map((res) => res.status()).sort(), statuses);
        const after = await collection(url);
        const matches = after.filter((row) => row.email === input.email);
        assert.equal(matches.length, twice && id === 'doublon' ? 2 : 1);
        for (const { id: key, ...value } of matches) {
          assert(Number.isInteger(key));
          assert.deepEqual(value, input);
        }
        assert.equal(new Set(after.map((row) => row.id)).size, after.length);
        assert.deepEqual(after.slice(-existing.length), existing);
        assert.equal(await page.getByText(input.email, { exact: true }).count(), matches.length);
      }
      await page.reload();
      await page.getByText('joelle+clic@example.test').waitFor();
      const expected = await collection(url);
      assert.equal(await page.locator('tbody tr').count(), expected.length);
      if (id === 'contacts') await fits(page);
    });
  });
}

test('La ville affichée après confirmation peut différer de la ville relue', async () => {
  await withApp('altere', async ({ page, url, writes }) => {
    await submit(page, 'clic');
    await confirmed(page);
    assert.equal(await page.getByText(sample.ville, { exact: true }).count(), 1);
    const ack = await writes[0].json();
    assert.equal(ack.ville, sample.ville);
    const match = (await collection(url)).find((c) => c.email === sample.email);
    assert.deepEqual(match, { ...sample, id: ack.id, ville: 'Tours' });
    await page.reload();
    await page.getByText('Tours', { exact: true }).waitFor();
    assert.equal(await page.getByText(sample.ville, { exact: true }).count(), 0);
  });
});

test('Un accusé 202 précède la visibilité des données en lecture', async () => {
  await withApp('retard', async ({ page, url, writes }) => {
    const start = performance.now();
    await submit(page, 'champ');
    await confirmed(page);
    assert.equal(writes[0].status(), 202);
    const limit = performance.now() + 5_000;
    let contacts = await collection(url);
    while (contacts.length === 2 && performance.now() < limit) {
      await delay(25);
      contacts = await collection(url);
    }
    assert(performance.now() - start >= 200);
    assert.equal(contacts.length, 3);
    assert.deepEqual(contacts[0], { ...sample, id: (await writes[0].json()).id });
  });
});

test('Une confirmation optimiste disparaît au rechargement', async () => {
  await withApp('fantome', async ({ page, url, writes }) => {
    const before = await collection(url);
    await submit(page, 'clic');
    await confirmed(page);
    assert.equal(writes[0].status(), 201);
    assert.equal(await page.getByText(sample.email).count(), 1);
    assert.deepEqual(await collection(url), before);
    await page.reload();
    await page.getByText('lina@example.test').waitFor();
    assert.equal(await page.getByText(sample.email).count(), 0);
  });
});

test('Un accusé sans lecture ne permet pas de connaître le nombre de fiches', async () => {
  await withApp('incomplet', async ({ page, url, writes }) => {
    await page.getByText(/répertoire est momentanément indisponible/i).waitFor();
    await submit(page, 'clic');
    await confirmed(page);
    assert.equal(writes[0].status(), 201);
    assert.deepEqual(await writes[0].json(), { accepted: true });
    const lookup = await fetch(new URL('/api/contacts', url));
    assert.equal(lookup.status, 503);
    assert(!Array.isArray(await lookup.json()));
    await page.reload();
    await page.getByText(/répertoire est momentanément indisponible/i).waitFor();
    assert.equal(await page.getByText(sample.email).count(), 0);
  });
});

test('Formulaire classique · la redirection 303 donne une liste lisible sans JavaScript', async () => {
  await withApp('classique', async ({ page, url, writes }) => {
    const contact = { ...sample, nom: 'Rose <Lune> & Soleil' };
    await submit(page, 'clic', contact);
    await page.waitForURL(new URL('/contacts', url).href);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].status(), 303);
    assert.equal(writes[0].headers().location, '/contacts');
    assert.match(writes[0].request().headers()['content-type'], /application\/x-www-form-urlencoded/);
    assert.deepEqual(writes[0].request().postDataJSON(), contact);
    assert.equal(await page.getByText(contact.nom, { exact: true }).count(), 1);
    await page.reload();
    assert.equal(writes.length, 1);
    assert.equal(await page.getByText(contact.email, { exact: true }).count(), 1);
    const reader = await browser.newPage({ javaScriptEnabled: false });
    try {
      await reader.goto(new URL('/contacts', url).href);
      assert.equal(await reader.getByText(contact.nom, { exact: true }).count(), 1);
      assert.equal(await reader.getByText(contact.ville, { exact: true }).count(), 1);
      await reader.getByRole('link', { name: 'Nouveau contact' }).click();
      await reader.getByLabel('Nom complet').waitFor();
      assert.equal(await reader.getByText(contact.email, { exact: true }).count(), 1);
    } finally {
      await reader.close();
    }
    await fits(page);
  });
});

test('Les brouillons sont relus sur le même navigateur et isolés entre profils', async () => {
  await withApp('brouillons', async ({ page, url, writes }) => {
    const otherTab = await page.context().newPage();
    await otherTab.goto(url);
    const title = 'Carnet de Camille';
    const text = 'Lys & roses <été>\nChoisir quatre teintes.';
    const content = page.getByLabel('Texte');
    await page.getByLabel('Titre').fill(title);
    await content.fill(text.split('\n')[0]);
    await content.press('Enter');
    await content.pressSequentially(text.split('\n')[1]);
    assert.equal(await content.inputValue(), text);
    assert.equal(await page.getByRole('heading', { name: title }).count(), 0);
    await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
    await page.getByText('Brouillon enregistré.').waitFor();
    await otherTab.getByRole('heading', { name: title }).waitFor();
    const notes = await otherTab.evaluate(() => JSON.parse(localStorage.getItem('aster.brouillons') ?? '[]'));
    assert.deepEqual(notes[0], { id: 3, titre: title, texte: text });
    await page.reload();
    assert.equal(await page.getByRole('heading', { name: title }).count(), 1);
    assert.equal(await page.getByText(text, { exact: true }).count(), 1);
    assert.equal(writes.length, 0);
    const other = await browser.newPage();
    try {
      await other.goto(url);
      assert.equal(await other.getByRole('heading', { name: title }).count(), 0);
      assert.equal(await other.getByRole('listitem').count(), 2);
    } finally {
      await other.close();
    }
    await fits(page);
  });
});

test('Le formulaire natif bloque une adresse incomplète et les serveurs restent isolés', async () => {
  await withApp('contacts', async ({ page, url, writes }) => {
    const second = await startDemo('contacts');
    try {
      const baseline = await collection(second.url);
      assert.notEqual(second.url, url);
      await submit(page, 'clic', { ...sample, email: 'joelle' });
      assert(
        await page
          .getByLabel('Adresse e-mail')
          .evaluate((el) => (el as HTMLInputElement).validity.typeMismatch),
      );
      assert.equal(writes.length, 0);
      assert.deepEqual(await collection(url), baseline);
      const longEntry = {
        nom: 'É'.repeat(100),
        email: 'n'.repeat(63) + '@example.test',
        ville: 'V'.repeat(100),
      };
      await submit(page, 'clic', longEntry);
      await confirmed(page);
      assert.equal((await collection(url)).length, 3);
      assert.deepEqual(await collection(second.url), baseline);
      await fits(page);
    } finally {
      await second.close();
    }
  });
});
