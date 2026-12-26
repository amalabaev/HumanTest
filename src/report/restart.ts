import type { RestartLab } from '../cli/restart';
import { logo } from './icons';
import { english, french } from './labels';
import { duration, quantity, utcDate, version } from './presentation';

export function restartHtml(report: RestartLab) {
  const fr = report.language === 'fr',
    t = fr ? french : english;
  const switcher = t('Étape de vérification', 'Verification step');
  const heading = report.ok
    ? t('Que reste-t-il après un redémarrage ?', 'What survives a restart?')
    : t('Un résultat inattendu demande vérification', 'A result needs investigation');
  const attention = t('Données fictives · SQLite', 'Synthetic data · SQLite');
  const cards = report.cases
    .map((c) => {
      const disk = c.storage === 'disk',
        id = disk ? 'disk' : 'temporary';
      const title = disk ? t('Table sur disque', 'On-disk table') : t('Table temporaire', 'Temporary table');
      const caption = disk
        ? t('Les fiches sont dans le fichier SQLite.', 'Records are stored in the SQLite file.')
        : t('Les fiches dépendent de la connexion initiale.', 'Records depend on the original connection.');
      const total = c.initial.runs[0].results.reduce((n, r) => n + r.trials.length, 0);
      const before = c.initial.runs[0].results
        .flatMap((r) => r.trials)
        .filter((r) => r.outcome === 'confirmed').length;
      const found = c.after.results.filter((r) => r.outcome === 'found').length;
      const same = c.after.results.filter((r) => r.sameIdentity).length;
      const missing = c.after.results.filter((r) => r.outcome === 'missing').length;
      const all = found === total && total > 0;
      const tiles = (n: number) =>
        Array.from(
          { length: Math.min(total, 24) },
          (_, i) => '<span class="record ' + (i < n ? 'saved' : 'empty') + '"><i></i><i></i><i></i></span>',
        ).join('');
      function state(n: number, later: boolean) {
        const label = later
          ? all
            ? t('Valeurs et identités retrouvées', 'Values and identities found')
            : missing === total
              ? t('Fiches absentes de la liste', 'Records absent from the list')
              : t('Résultat à examiner', 'Review required')
          : before === total
            ? t('Une fiche exacte par geste', 'One exact record per gesture')
            : t('Résultat initial partiel', 'Partial initial result');
        return (
          '<div class="phase ' +
          (later ? 'after' : 'before') +
          (n !== total ? ' warn' : '') +
          '">' +
          '<div class="amount">' +
          quantity(n) +
          '<span> / ' +
          quantity(total) +
          '</span></div>' +
          '<p class="result">' +
          label +
          '</p><div class="tiles" aria-hidden="true">' +
          tiles(n) +
          '</div>' +
          '<p class="small">' +
          (later
            ? t('Identités inchangées', 'Unchanged IDs') +
              ' ' +
              quantity(same) +
              ' · ' +
              t('Introuvables', 'Missing') +
              ' ' +
              quantity(missing)
            : t('Écritures observées par le serveur', 'Server writes') + ' ' + quantity(c.beforeStop.writes)) +
          '</p>' +
          '<a href="./' +
          id +
          '-' +
          (later ? 'after' : 'before') +
          '.html">' +
          (later
            ? t('Consulter la relecture', 'Open later check')
            : t('Consulter le test initial', 'Open initial check')) +
          ' <span aria-hidden="true">↗</span></a></div>'
        );
      }
      return (
        '<article><h2>' +
        title +
        '</h2><p class="caption">' +
        caption +
        '</p>' +
        state(before, false) +
        state(found, true) +
        '</article>'
      );
    })
    .join('');
  const totalWrites = report.cases.reduce((n, x) => n + x.reopened.postAttempts, 0);
  const processes = report.cases.filter((x) => x.differentProcess).length;
  const reads = report.cases.reduce((n, x) => n + x.after.reads, 0);
  const when = report.cases[0]?.initial.generatedAt;
  return (
    '<!doctype html><html lang="' +
    (fr ? 'fr' : 'en') +
    '"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<title>HumanTest · ' +
    heading +
    '</title><style>' +
    style +
    '</style><body><main>' +
    '<header><div class="brand">' +
    logo +
    'HumanTest <small>v' +
    version(report.version) +
    '</small></div><span class="stamp">' +
    (when ? utcDate(t, when) : '') +
    '</span></header>' +
    '<div class="eyebrow">' +
    attention +
    '</div><h1>' +
    heading +
    '</h1>' +
    '<p class="intro">' +
    t(
      'Le même formulaire écrit dans deux bases. HumanTest relit les fiches avant et après la fermeture complète de chaque serveur.',
      'One form writes to two stores. HumanTest reads the records before and after each server is completely stopped and restarted.',
    ) +
    '</p>' +
    '<fieldset><legend>' +
    switcher +
    '</legend>' +
    '<input type="radio" id="before" name="phase"><label for="before">' +
    t('Avant l’arrêt', 'Before stop') +
    '</label>' +
    '<input type="radio" id="after" name="phase" checked><label for="after">' +
    t('Après relance', 'After restart') +
    '</label>' +
    '<div class="cards">' +
    cards +
    '</div></fieldset>' +
    '<div class="proof"><strong>' +
    t('Contrôle indépendant', 'Independent check') +
    '</strong>' +
    '<span>' +
    quantity(processes) +
    ' ' +
    t('nouveaux processus', 'new processes') +
    '</span><span>' +
    quantity(reads) +
    ' ' +
    t('lectures de contrôle', 'verification reads') +
    '</span>' +
    '<span>' +
    quantity(totalWrites) +
    ' ' +
    t('nouvel envoi', 'new submissions') +
    '</span></div>' +
    '<footer>' +
    t(
      'La démonstration rouvre les fichiers en lecture seule. Les compteurs excluent la fiche fournie au départ. Le résultat concerne les fiches et le redémarrage observés.',
      'The demonstration reopens the files read-only. Counts exclude the initial seed record. Results cover the observed records and restart.',
    ) +
    '<b>' +
    t('Durée', 'Elapsed') +
    ' ' +
    duration(t, report.elapsedMs) +
    '</b></footer></main></body></html>'
  );
}

const style =
  '' +
  '*{box-sizing:border-box}body{--ink:#123831;--soft:#f5f6f2;--line:#d5dfd9;--muted:#46645e;--ok:#0f6452;margin:0;background:var(--soft);color:var(--ink);font:15px/1.55 system-ui,-apple-system,sans-serif}' +
  'main{width:min(930px,92%);margin:auto}header,.brand,.proof,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between;padding:20px 0;border-bottom:1px solid var(--line)}' +
  '.brand{font-size:21px;font-weight:750;letter-spacing:-.04em}.stamp,.small,footer{font-size:12px;color:var(--muted)}.brand small,.eyebrow{font:600 11px ui-monospace,monospace;letter-spacing:.06em}' +
  '.eyebrow{margin:38px 0 10px;text-transform:uppercase;color:var(--ok)}h1,h2,p{margin:0}h1{font-size:clamp(28px,4.5vw,44px);line-height:1.12;letter-spacing:-.05em}.intro{max-width:72ch;color:var(--muted);margin:14px 0 22px;font-size:16px}' +
  'fieldset{border:0;padding:0;margin:0;min-width:0}legend,input{position:absolute;clip:rect(0,0,0,0);width:1px;height:1px;overflow:hidden}label{display:inline-block;border:1px solid var(--line);border-radius:9px;padding:9px 16px;cursor:pointer;font-size:14px;font-weight:600;background:white;margin-right:6px}input:checked+label{background:var(--ink);color:white;border-color:var(--ink)}input:focus-visible+label,a:focus-visible{outline:3px solid #318cca;outline-offset:3px}' +
  '#before:checked~.cards .after,#after:checked~.cards .before{display:none}.cards{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px}article{padding:24px 26px;border-radius:16px;border:1px solid var(--line);background:#fff}h2{font-size:21px;letter-spacing:-.03em}.caption{font-size:14px;color:var(--muted);min-height:48px}' +
  '.phase{border-top:1px solid var(--line);padding-top:14px;color:var(--ok)}.phase.warn{color:#a22b1b}.amount{font-size:54px;line-height:1.05;font-weight:690;font-variant-numeric:tabular-nums;letter-spacing:-.055em}.amount span{font-size:26px;color:var(--muted);font-weight:500}.result{font-weight:660;margin:6px 0 16px}' +
  '.tiles{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.record{position:relative;width:29px;height:34px;display:grid;gap:3px;align-content:center;border-radius:5px;padding:5px;color:var(--ok);background:#e2f4e9}.record i{height:2px;background:currentColor;border-radius:2px}.record i:last-child{width:65%}.record.empty{border:1px dashed #bc6758;color:#cc8679;background:#fff4f0}.empty i{visibility:hidden}' +
  'a{display:inline-block;margin-top:17px;font-size:14px;color:var(--ink);font-weight:630;text-underline-offset:4px}a:hover{color:#00806b}.proof{margin-top:16px;justify-content:space-between;color:#effff7;background:var(--ink);padding:18px 24px;border-radius:14px;font-size:14px}.proof strong{color:#bdf7a7}footer{align-items:flex-start;justify-content:space-between;margin:20px 0 36px;flex-wrap:nowrap}footer b{white-space:nowrap}' +
  '@media(max-width:680px){.cards{grid-template-columns:1fr}.eyebrow{margin-top:24px}.caption{min-height:0;margin-bottom:16px}article{padding:20px}footer,.proof{align-items:flex-start;flex-direction:column}label{font-size:13px;padding:9px 12px}.proof{gap:4px}}@media(max-width:400px){.stamp{display:none}}' +
  '@media print{body{background:white}label,input,a{display:none!important}.cards{grid-template-columns:1fr 1fr}article,.proof{break-inside:avoid}.proof,.proof strong{color:var(--ink);background:transparent}#before:checked~.cards .after,#after:checked~.cards .after{display:block!important}.cards .before{display:none!important}.after:before{content:"02 · SQLite";font-size:10px}}';
