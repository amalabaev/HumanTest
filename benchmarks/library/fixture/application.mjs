import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const dossier = new URL('./donnees/', import.meta.url);
const styles = readFileSync(new URL('./public/style.css', import.meta.url));
const script = readFileSync(new URL('./public/creation.js', import.meta.url));

function echapper(texte) {
  return String(texte)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function page(titre, contenu) {
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="/style.css">
  <title>${titre} · Bibliothèque du quartier</title>
</head>
<body>
  <header><a href="/">Bibliothèque du quartier</a></header>
  ${contenu}
</body>
</html>`;
}

function catalogue(livres, ajout) {
  const nombre = livres.length;
  const message = livres.some((l) => String(l.id) === ajout)
    ? '<p class="succes" role="status">Livre ajouté au catalogue.</p>'
    : '';
  const liste =
    nombre === 0
      ? `<div class="vide">
         <strong>Le catalogue est vide</strong>
         <p>Ajoutez un premier livre pour commencer.</p>
       </div>`
      : `<div class="liste">
         <table>
           <thead><tr><th scope="col">Titre</th><th scope="col">Auteur</th><th scope="col">Éditeur</th></tr></thead>
           <tbody>${livres
             .map(
               (livre) => `
             <tr>
               <th scope="row">${echapper(livre.titre)}</th>
               <td>${echapper(livre.auteur)}</td>
               <td>${echapper(livre.editeur)}</td>
             </tr>`,
             )
             .join('')}
           </tbody>
         </table>
       </div>`;
  return page(
    'Catalogue',
    `<main>
    <div class="entete">
      <div><h1>Catalogue</h1><p>${nombre} livre${nombre > 1 ? 's' : ''}</p></div>
      <a class="bouton" href="/livres/nouveau">Ajouter un livre</a>
    </div>
    ${message}
    ${liste}
  </main>`,
  );
}

const creation = page(
  'Ajouter un livre',
  `<main class="creation">
  <h1>Ajouter un livre</h1>
  <p>Tous les champs sont obligatoires.</p>
  <form action="/livres" method="post">
    <label for="titre">Titre</label>
    <input id="titre" name="titre" type="text" required maxlength="180">
    <label for="auteur">Auteur</label>
    <input id="auteur" name="auteur" type="text" required maxlength="120">
    <label for="editeur">Éditeur</label>
    <input id="editeur" name="editeur" type="text" required maxlength="120">
    <div class="actions">
      <button class="bouton" type="submit">Enregistrer le livre</button>
      <a href="/">Annuler</a>
    </div>
  </form>
  <script src="/creation.js"></script>
</main>`,
);

function repondre(res, statut, contenu, type = 'text/html') {
  res.writeHead(statut, { 'Content-Type': type + '; charset=utf-8' });
  res.end(contenu);
}

export function creerApplication() {
  mkdirSync(dossier, { recursive: true });
  const db = new DatabaseSync(fileURLToPath(new URL('bibliotheque.sqlite', dossier)));
  db.exec(`CREATE TABLE IF NOT EXISTS livres (
    id INTEGER PRIMARY KEY,
    titre TEXT NOT NULL,
    auteur TEXT NOT NULL,
    editeur TEXT NOT NULL,
    cree_le TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  const ajouter = db.prepare('INSERT INTO livres (titre, auteur, editeur) VALUES (?, ?, ?)');
  const lister = db.prepare('SELECT id, titre, auteur, editeur FROM livres ORDER BY id DESC');

  const serveur = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    try {
      const host = '127.0.0.1:' + serveur.address().port;
      if (req.headers.host !== host) return repondre(res, 403, 'Origine non autorisée', 'text/plain');
      const url = new URL(req.url, 'http://' + host);
      if (req.method === 'GET') {
        if (url.pathname === '/') {
          return repondre(res, 200, catalogue(lister.all(), url.searchParams.get('ajout')));
        }
        if (url.pathname === '/livres/nouveau') return repondre(res, 200, creation);
        if (url.pathname === '/style.css') return repondre(res, 200, styles, 'text/css');
        if (url.pathname === '/creation.js') return repondre(res, 200, script, 'text/javascript');
      }
      if (req.method === 'POST' && url.pathname === '/livres') {
        if (req.headers.origin && req.headers.origin !== url.origin) {
          return repondre(res, 403, 'Origine non autorisée', 'text/plain');
        }
        if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
          return repondre(res, 415, 'Formulaire attendu', 'text/plain');
        }
        let corps = '';
        req.setEncoding('utf8');
        for await (const fragment of req) {
          corps += fragment;
          if (corps.length > 16384) return repondre(res, 413, 'Fiche trop longue', 'text/plain');
        }
        const champs = new URLSearchParams(corps);
        const resultat = ajouter.run(
          champs.get('titre') ?? 'Sans titre',
          champs.get('auteur') ?? 'Anonyme',
          champs.get('editeur') ?? 'Non renseigné',
        );
        res.writeHead(303, { Location: '/?ajout=' + resultat.lastInsertRowid });
        return res.end();
      }
      return repondre(res, 404, 'Page introuvable', 'text/plain');
    } catch (erreur) {
      console.error(erreur);
      if (!res.headersSent) repondre(res, 500, 'Enregistrement impossible', 'text/plain');
      else res.destroy();
    }
  });

  serveur.once('close', () => db.close());
  return serveur;
}
