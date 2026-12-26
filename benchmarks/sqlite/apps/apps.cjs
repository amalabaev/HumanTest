'use strict';

// The catalogue describes the running applications only. The frozen oracle is never
// loaded by the web server or sent to the browser.
function field(key, label, options) {
  return options ? { key, label, options } : { key, label };
}

function app(lang, framework, slug, brand, title, intro, action, collection, fields, example, extra) {
  return {
    lang,
    framework,
    slug,
    brand,
    title,
    intro,
    action,
    collection,
    fields,
    example,
    palette: 'navy',
    layout: 'table',
    ...extra,
  };
}

const mineral = app(
  'en',
  'vue',
  'samples',
  'Field cabinet',
  'New sample',
  'Write a label for the cabinet and a description for the archive. Only labels appear in this catalogue.',
  'Add sample',
  'Cabinet labels',
  [field('sample', 'Sample label'), field('description', 'Archive description')],
  ['North ridge', 'Fine-grained sandstone'],
  { projection: 1, palette: 'stone', layout: 'tiles' },
);

const apps = {
  e6e8c7: app(
    'fr',
    'html',
    'livres',
    'La Traverse',
    'Nouveau livre',
    'Inscrivez une référence dans le catalogue de la bibliothèque.',
    'Ajouter le livre',
    'Livres du catalogue',
    [field('titre', 'Titre du livre'), field('rayon', 'Rayon')],
    ['La ligne des crêtes', 'Voyages'],
    { palette: 'wine' },
  ),

  '85d407': app(
    'en',
    'react',
    'trails',
    'Trail notebook',
    'New trail',
    'Record a route and one landmark to help the walking group find it.',
    'Add trail',
    'Trail register',
    [field('trail', 'Trail name'), field('landmark', 'Starting landmark')],
    ['Marsh loop', 'Old footbridge'],
    { palette: 'forest', layout: 'tiles' },
  ),

  a4eb5a: app(
    'fr',
    'vue',
    'massifs',
    'Le jardin partagé',
    'Nouveau massif',
    'Renseignez le secteur et le repère qui figurent sur le plan du jardin.',
    'Créer le massif',
    'Massifs du jardin',
    [
      field('massif', 'Nom du massif'),
      field('secteur', 'Secteur', ['Vergers', 'Serres', 'Plateau']),
      field('repere', 'Repère sur le plan'),
    ],
    ['Les bleuets', 'Plateau', 'Allée des érables'],
    { palette: 'forest' },
  ),

  a0c08d: app(
    'en',
    'html',
    'workshops',
    'Open studios',
    'New workshop',
    'Add a workshop and its room to the studio programme.',
    'Create workshop',
    'Workshop programme',
    [field('workshop', 'Workshop name'), field('room', 'Room')],
    ['Riso basics', 'Paper studio'],
    { outsideButton: true, layout: 'tiles', palette: 'amber' },
  ),

  c60018: app(
    'fr',
    'react',
    'parcours',
    'Traversées',
    'Nouveau parcours',
    'Donnez un nom au parcours et précisez le lieu de départ.',
    'Ajouter le parcours',
    'Parcours enregistrés',
    [field('parcours', 'Nom du parcours'), field('depart', 'Lieu de départ')],
    ['Entre les saules', 'Moulin du bourg'],
    { storage: 'noSecond', palette: 'forest' },
  ),

  '9ebd76': app(
    'en',
    'vue',
    'exhibits',
    'Gallery notes',
    'New exhibit',
    'Log an exhibit and the gallery where it will be displayed.',
    'Add exhibit',
    'Exhibit directory',
    [field('exhibit', 'Exhibit name'), field('gallery', 'Gallery')],
    ['The shifting coast', 'North wing'],
    { storage: 'swap', layout: 'tiles', palette: 'wine' },
  ),

  db013f: app(
    'fr',
    'react',
    'melanges',
    'Le carnet des épices',
    'Nouveau mélange',
    'Ajoutez une recette au répertoire partagé et indiquez son ingrédient principal.',
    'Créer le mélange',
    'Mélanges enregistrés',
    [field('melange', 'Nom du mélange'), field('ingredient', 'Ingrédient principal')],
    ['Soleil du matin', 'Cardamome'],
    { storage: 'rollback', layout: 'tiles', palette: 'amber' },
  ),

  '30fab6': app(
    'en',
    'html',
    'displays',
    'Exhibition desk',
    'New display',
    'Enter a display and its location on the exhibition floor.',
    'Add display',
    'Registered displays',
    [field('display', 'Display name'), field('location', 'Location')],
    ['Moving pictures', 'East hall'],
    { storage: 'twice' },
  ),

  466216: app(
    'fr',
    'vue',
    'pieces',
    'Terre et feu',
    'Nouvelle pièce',
    'Consignez le nom de la pièce et le matériau de façonnage.',
    'Ajouter la pièce',
    'Pièces de l’atelier',
    [field('piece', 'Nom de la pièce'), field('materiau', 'Matériau')],
    ['Grand vase', 'Grès blanc'],
    { keyboard: 'material', layout: 'tiles', palette: 'amber' },
  ),

  '0c1761': app(
    'en',
    'react',
    'projects',
    'Design commons',
    'New project',
    'Add a project and its studio to the local directory.',
    'Create project',
    'Studio projects',
    [field('project', 'Project name'), field('studio', 'Studio')],
    ['Street gardens', 'Blue house'],
    { keyboard: 'shortcut' },
  ),

  '83cea4': app(
    'en',
    'dom',
    'seeds',
    'Seed library',
    'New seed packet',
    'Use the plant name and variety printed on the packet.',
    'Add packet',
    'Seed packets',
    [field('plant', 'Plant name'), field('variety', 'Variety')],
    ['Tomato', 'Yellow pear'],
    { palette: 'forest' },
  ),

  '3884f5': app(
    'fr',
    'vue',
    'series',
    'Les archives de l’image',
    'Nouvelle série',
    'Référencez une série et le support conservé aux archives.',
    'Ajouter la série',
    'Séries répertoriées',
    [field('serie', 'Nom de la série'), field('support', 'Support')],
    ['Rives de Loire', 'Papier mat'],
    { storage: 'previewError', palette: 'stone' },
  ),

  '4761e2': app(
    'en',
    'react',
    'books',
    'The reading room',
    'New book',
    'Register a new book and its series in the reading list.',
    'Add book',
    'Reading list',
    [field('title', 'Book title'), field('series', 'Series name')],
    ['The copper mine', 'Landscape essays'],
    { storage: 'sameId', palette: 'wine', layout: 'tiles' },
  ),

  '5f96cc': app(
    'fr',
    'html',
    'itineraires',
    'Carnet de route',
    'Nouvel itinéraire',
    'Ajoutez un itinéraire et son étape principale au carnet de route.',
    'Créer l’itinéraire',
    'Itinéraires enregistrés',
    [field('itineraire', 'Nom de l’itinéraire'), field('etape', 'Étape principale')],
    ['Les canaux', 'Écluse du port'],
    { storage: 'temporary', palette: 'stone' },
  ),

  '2a0078': { ...mineral },
  268669: { ...mineral, storage: 'noSecond' },
};

module.exports = (code) => {
  if (!Object.hasOwn(apps, code)) throw new Error('Unknown application');
  const app = apps[code];
  return { ...app, endpoint: (app.framework === 'html' ? '/' : '/api/') + app.slug };
};
