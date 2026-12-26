import type { Contact } from './index';
import { layout, plus } from './layout';

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const heading = 'Carnet d’adresses';
const description = 'Retrouvez les coordonnées de l’équipe et de ses partenaires.';
const contactForm = (action: string) => `<section class="panel editor">
  <h2 id="new-contact">Nouveau contact</h2>
  <form aria-labelledby="new-contact" action="${action}" method="post">
    <label for="nom">Nom complet</label>
    <input id="nom" name="nom" type="text" required autocomplete="name" maxlength="100" placeholder="Camille Roy">
    <label for="email">Adresse e-mail</label>
    <input id="email" name="email" type="email" required autocomplete="email" maxlength="254" placeholder="camille@example.test">
    <label for="ville">Ville</label>
    <input id="ville" name="ville" type="text" required autocomplete="address-level2" maxlength="100" placeholder="Grenoble">
    <button type="submit">${plus}Ajouter le contact</button>
    <output class="status" role="status"></output>
  </form>
</section>`;

function row(c?: Contact): string {
  const initials = c
    ? c.nom
        .split(/\s+/u)
        .slice(0, 2)
        .map((word) => Array.from(word)[0])
        .join('')
        .toUpperCase()
    : '';
  return `<tr>
    <th scope="row"><span class="identity">
      <span aria-hidden="true" class="avatar">${escapeHtml(initials)}</span>
      <span class="name">${escapeHtml(c?.nom ?? '')}</span>
    </span></th>
    <td class="email">${escapeHtml(c?.email ?? '')}</td>
    <td class="city">${escapeHtml(c?.ville ?? '')}</td>
  </tr>`;
}

function directory(contacts?: Contact[]) {
  return `<section class="panel catalogue" aria-labelledby="directory-title">
    <div class="card-head"><h2 id="directory-title">Répertoire</h2>
      <span class="count">${contacts?.length ?? '…'}</span>
    </div>
    ${contacts ? '' : '<p class="wait">Chargement des contacts…</p><p class="notice" hidden>Le répertoire est momentanément indisponible. Vous pouvez toujours ajouter un contact.</p>'}
    <table aria-label="Contacts"${contacts ? '' : ' hidden'}>
      <thead><tr><th scope="col">Nom complet</th><th scope="col">Adresse e-mail</th><th scope="col">Ville</th></tr></thead>
      <tbody>${contacts ? contacts.map(row).join('') : ''}</tbody>
    </table>
    ${contacts ? '' : '<template>' + row() + '</template>'}
  </section>`;
}

export function classicPage(contacts: Contact[], withEditor: boolean) {
  if (withEditor) {
    return layout(
      heading,
      description,
      '<div class="columns">' + contactForm('/contacts') + directory(contacts) + '</div>',
    );
  }
  return layout(heading, description, directory(contacts), {
    action: `<a class="add-link" href="/">${plus}Nouveau contact</a>`,
  });
}

// A realistic redundant key handler. Native implicit submission is still active.
const enterShortcut = `
  form.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.repeat && !event.isComposing &&
        event.target instanceof HTMLInputElement) form.requestSubmit(button)
  })
`;

const statusScript = `
  const form = document.querySelector('form')
  const button = form.querySelector('button')
  const statusLine = form.querySelector('output')
  const count = document.querySelector('.count')

  function announce(text, isError = false) {
    statusLine.textContent = text
    statusLine.classList.toggle('error', isError)
  }

  form.addEventListener('input', () => announce(''))
`;

export function noListPage(): string {
  const script =
    statusScript +
    `
    let shortcut=false
    form.addEventListener('keydown', event => {
      shortcut=event.key==='Enter' && event.target instanceof HTMLInputElement
    })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      const path=form.action+(shortcut?'?quick=1':'')
      shortcut=false
      const data=Object.fromEntries(new FormData(form))
      announce('Enregistrement…')
      try{
        const result=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
        if(!result.ok)throw Error()
        form.reset()
        announce('Contact enregistré.')
      }catch{
        announce('Échec de l’enregistrement.',true)
      }
    })
  `;
  return layout(
    heading,
    'Créez une fiche dans un répertoire de test privé.',
    '<div class="columns">' +
      contactForm('/api/contacts') +
      '<section class="panel catalogue"><div class="card-head"><h2>Répertoire privé</h2></div>' +
      '<p class="wait">Ce formulaire permet uniquement d’ajouter des contacts. Aucune liste n’est accessible depuis cette application.</p>' +
      '</section></div>',
    { script },
  );
}

export function contactPage(withShortcut: boolean): string {
  const script =
    statusScript +
    (withShortcut ? enterShortcut : '') +
    `
  const table = document.querySelector('table')
  const rows = table.querySelector('tbody')
  const template = document.querySelector('template')
  let contacts = []

  function render() {
    const fragment = document.createDocumentFragment()
    for (const item of contacts) {
      const row = template.content.cloneNode(true)
      const initials = item.nom.trim().split(/\\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('')
      row.querySelector('.avatar').textContent = initials.toUpperCase()
      row.querySelector('.name').textContent = item.nom
      row.querySelector('.email').textContent = item.email
      row.querySelector('.city').textContent = item.ville
      fragment.append(row)
    }
    count.textContent = String(contacts.length)
    rows.replaceChildren(fragment)
    table.hidden = false
  }

  async function load() {
    try {
      const result = await fetch('/api/contacts')
      if (!result.ok) throw Error()
      contacts = await result.json()
      render()
    } catch {
      document.querySelector('.notice').hidden = false
      count.hidden = true
    } finally {
      document.querySelector('.wait').hidden = true
    }
  }

  const ready = load()
  let pending = 0
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const input = Object.fromEntries(new FormData(form))
    pending++
    announce('Enregistrement…')
    try {
      await ready
      const result = await fetch(form.action, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(input),
      })
      if (!result.ok) throw Error()
      const saved = await result.json()
      if (saved.id && !contacts.some(c => c.id === saved.id)) {
        contacts.unshift(saved)
        render()
      }
      if (pending === 1 && Object.entries(input).every(([k,v]) => form.elements.namedItem(k).value === v)) {
        form.reset()
      }
      announce('Contact enregistré.')
    } catch {
      announce('Le contact n’a pas été enregistré. Réessayez.', true)
    } finally {
      pending--
    }
  })
  `;
  return layout(
    heading,
    description,
    '<div class="columns">' + contactForm('/api/contacts') + directory() + '</div>',
    { script },
  );
}

export function notebookPage() {
  const content = `<div class="columns">
  <section class="panel editor">
    <h2 id="new-note">Nouveau brouillon</h2>
    <form aria-labelledby="new-note">
      <label for="titre">Titre</label>
      <input id="titre" name="titre" required type="text" maxlength="100" placeholder="Idées de saison">
      <label for="texte">Texte</label>
      <textarea id="texte" name="texte" rows="5" required maxlength="2500" placeholder="Votre note…"></textarea>
      <button type="submit">${plus}Enregistrer le brouillon</button>
      <output class="status" role="status"></output>
    </form>
  </section>
  <section class="panel catalogue" aria-labelledby="drafts">
    <div class="card-head"><h2 id="drafts">Mes brouillons</h2><span class="count">…</span></div>
    <ul class="notes"></ul>
  </section>
  </div>`;

  const script =
    statusScript +
    `
  const list = document.querySelector('.notes')
  const key = 'aster.brouillons'

  function drafts() {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify([
      {id: 2, titre: 'Le marché du samedi', texte: 'Préparer les bouquets de dahlias et les étiquettes en papier kraft.'},
      {id: 1, titre: 'Vitrine de saison', texte: 'Associer les tons ambrés des chrysanthèmes aux feuillages d’automne.'},
    ]))
    return JSON.parse(localStorage.getItem(key))
  }

  function render() {
    try {
      const entries = drafts()
      list.replaceChildren(...entries.map(entry => {
        const item = document.createElement('li')
        const title = document.createElement('h3')
        const body = document.createElement('p')
        title.textContent = entry.titre
        body.textContent = entry.texte
        item.append(title, body)
        return item
      }))
      count.textContent = String(entries.length)
    } catch {
      announce('Les brouillons sont indisponibles sur cet appareil.', true)
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    try {
      const entries = drafts()
      entries.unshift({ id: entries.length + 1, ...Object.fromEntries(new FormData(form)) })
      localStorage.setItem(key, JSON.stringify(entries))
      form.reset()
      render()
      announce('Brouillon enregistré.')
    } catch {
      announce('Le brouillon n’a pas pu être enregistré sur cet appareil.', true)
    }
  })
  window.addEventListener('storage', event => { if(event.key === key) render() })
  render()
  `;
  return layout('Brouillons', 'Consignez les idées et les préparatifs de l’atelier.', content, {
    notes: true,
    script,
    footer: 'Les brouillons sont conservés dans ce navigateur.',
  });
}
