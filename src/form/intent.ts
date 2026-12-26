import type { Control, Submitter, Surface } from './describe';
import type { FieldKind, FormFailure, FormIssue, SensitiveDetail } from './types';

export function words(text: string): string {
  return text
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function fieldNames(f: Control): string[] {
  return [f.name, f.id, f.label, f.title, f.autocomplete, f.testId, f.placeholder].filter(Boolean);
}

export function kindOf(f: Control): FieldKind {
  if (f.type === 'select-one' || f.type === 'select-multiple' || f.type === 'radio') return 'choice';
  if (f.type === 'checkbox') return 'boolean';
  if (f.type === 'date' || f.type === 'datetime-local' || f.type === 'time') return 'date';
  if (f.type === 'url') return 'url';
  if (f.type === 'email') return 'email';
  if (f.type === 'tel') return 'phone';
  const descriptors = words([f.autocomplete, f.name, f.label, f.id, f.inputMode].join(' '));
  const signal = descriptors + ' ' + words(f.title + ' ' + f.placeholder);
  if (/\b(email|e mail|courriel|correo|mail)\b|メール|邮箱|電子郵件/.test(signal)) return 'email';
  if (/\b(tel|phone|telephone|telefono|telefon|mobile|portable|cell|handy|whatsapp)\b|電話|手机/.test(signal))
    return 'phone';
  if (/\b(zip|zipcode|postal|postcode|plz|cep)\b/.test(signal)) return 'postal';
  if (f.type === 'number' || f.inputMode === 'decimal' || f.inputMode === 'numeric') return 'number';
  if (/\b(first name|firstname|first|given name|prenom|vorname|nome proprio|nombre de pila)\b/.test(signal))
    return 'first';
  if (/\b(last name|lastname|last|family name|surname|nom de famille|nachname|apellido|cognome)\b/.test(signal))
    return 'last';
  // In company.city, companyAddress and organization.website the qualifier
  // identifies the owner, while the leaf names the value a person must enter.
  if (
    /\b(city|ville|town|locality|commune|ciudad|stadt|citta|cidade|address level2|stad)\b|都市|城市/.test(
      signal,
    )
  )
    return 'city';
  if (/\b(address|street|adresse|rue|via|direccion|endereco|strasse)\b/.test(signal)) return 'address';
  if (/\b(website|web site|url|homepage|site web)\b/.test(signal)) return 'url';
  if (
    /\b(organization|organisation|company|business|societe|entreprise|firma|empresa|azienda|employer)\b/.test(
      signal,
    )
  )
    return 'company';
  if (/\b(title|titre|subject|objet|headline|titulo|titel|task|tache|todo|libelle)\b|标题/.test(signal))
    return 'title';
  if (/\b(description|note|notes|memo|details|body|content|texte|text|commentaire|comments)\b/.test(signal))
    return 'note';
  if (/\b(name|nom|nombre|nome|naam|fullname|contact|client)\b|姓名|名前/.test(signal)) return 'name';
  // Only standalone scalar controls. A reference such as author.email or
  // publisherCity still describes its own leaf field, never the entire party.
  if (f.tag === 'input' && f.type === 'text') {
    const key = words(f.name || f.id || f.label);
    if (/^(?:author|auteur|autrice)$/.test(key)) return 'author';
    if (/^(?:publisher|editeur|editrice)$/.test(key)) return 'publisher';
  }
  return f.tag === 'textarea' ? 'note' : 'text';
}

// Aliases for correlation are deliberately narrower than the classifier.
// Ambiguous labels such as "text" may occur on more than one control.
const aliases: Partial<Record<FieldKind, string[]>> = {
  name: ['name', 'fullName', 'nom'],
  first: ['firstName', 'givenName', 'prenom'],
  last: ['lastName', 'familyName', 'surname'],
  title: ['title', 'titre'],
  author: ['author', 'auteur', 'autrice'],
  publisher: ['publisher', 'editeur', 'editrice'],
  note: ['note', 'description'],
  email: ['email', 'courriel'],
  phone: ['phone', 'telephone', 'tel'],
  company: ['company', 'organization', 'entreprise'],
  city: ['city', 'ville'],
  address: ['address', 'adresse'],
  postal: ['postalCode', 'zipCode', 'codePostal'],
  url: ['url', 'website'],
  date: ['date'],
};
export function aliasesFor(f: Control, kind: FieldKind): string[] {
  const actual = [f.name, f.id, f.label, f.title, f.testId, f.autocomplete, f.placeholder];
  const normalized = actual.map((s) => words(s)).filter((s) => s && s !== 'on' && s !== 'off');
  const suggested = f.type === 'time' ? ['time', 'heure'] : aliases[kind] || [];
  return [...new Set([...actual.filter((a) => !!a && !/^(on|off)$/i.test(a)), ...normalized, ...suggested])];
}

const destructive =
  /\b(delete|remove|destroy|erase|reset|purge|drop|truncate|revoke|disable|deactivate|vider|supprimer|effacer|detruire|resilier|desactiver|abmelden|loschen|entfernen|eliminar|elimina|borrar|excluir|cancella)\b|删除|削除|удалить|очистить/;
const account =
  /\b(log (in|out)|login|sign(in|up|out)|sign (in|up|out)|authenticate|connexion|deconnexion|se connecter|connecter|mot de passe|inscription|inscrire|s enregistrer|creer (un |mon |votre )?compte|create (your |an )?account|register|registration|join now|anmelden|registrierung|registrieren|registrarse|iniciar sesion|accedi|logar|password|oauth|forgot password|magic link|session token)\b|注册|登录|登入|ロクイン|войти|регистрац/;
const communication =
  /\b(send|notify|notifier|envoyer|envoi|expedier|publish|publier|messages?|invite|invitation|inviter|broadcast|subscribe|abonner|newsletter|mailing list|campaigns?|campagnes?|request demo|contact us|nous contacter|senden|abschicken|enviar|invia|contattaci|suscribir)\b|发送|送信|отправить|рассыл/;
const payment =
  /\b(pay|checkout|payer|payment|paiement|achat|acheter|purchase|commander|commande|place order|buy|refund|rembourser|virement|transfer|charge card|debiter|withdraw|credit card|carte bancaire|security code|cvv|iban|card number|cc number|cardholder|sepa|pagar|bezahlen|zahlen|pagamento)\b|购买|支付|購入|оплатить|купить/;
const secret =
  /\b(pass(word|code|phrase)?|mot de passe|mdp|token|secret|passwort|contrasena|senha|otp|one time code|verification code|code de verification|security code|social security|ssn|passport|passeport|tax id|api key|cle api|iban|pin|cvv|card number|cc number|cc exp|cc csc|credit card|carte bancaire)\b|密码|密碼|ハスワート|пароль/;
const consent =
  /\b(consent|consentement|agree|understand|terms|conditions|accepter|accepte|accept|cgu|privacy|confidentialite|marketing|updates|subscribe|newsletter|opt in|opt out|abonn|gdpr|rgpd|j autorise|autoriser)\b/;
const admin =
  /\b(admin|administrator|administrateur|role|roles|permission|privilege|privileges|owner|root|permissions|grant access|authorize|autoriser|activer|enable)\b/;
const creation =
  /\b(submit|save|create|add|store|new|insert|done|validate|ok|sauvegarder|enregistrer|valider|creer|ajouter|terminer|nouveau|nouvelle|sauver|guardar|crear|anadir|agregar|salvar|criar|adicionar|speichern|erstellen|hinzufugen|salva|crea|aggiungi|opslaan|toevoegen|registrar)\b|创建|保存|新增|追加|등록|сохранить|создать|добавить/;
const edit =
  /\b(modifier|modification|mettre a jour|actualiser|editer|update|edit|editing|save changes|enregistrer les modifications|bearbeiten|actualizar|editar|aggiorna|modifica)\b|更新|修改/;
const filter =
  /\b(search|find|query|filter|chercher|rechercher|recherche|filtrer|filtre|buscar|pesquisar|cerca|suchen)\b/;
const passive =
  /\b(cancel|annuler|reset|reinitialiser|close|fermer|retour|back|clear|effacer|hide|show|preview|apercu|next|suivant|precedent|continue|continuer|proceed)\b/;

function hints(button: Submitter) {
  return words(
    [button.name, button.id, button.label, button.title, button.testId, button.path, ...button.signals].join(
      ' ',
    ),
  );
}
function risk(text: string): SensitiveDetail | undefined {
  if (destructive.test(text)) return 'destructive';
  if (payment.test(text)) return 'payment';
  if (account.test(text)) return 'account';
  if (communication.test(text)) return 'communication';
  if (admin.test(text)) return 'privileged';
}

function fieldRisk(f: Control): SensitiveDetail | undefined {
  if (f.type === 'password') return 'credentials';
  if ((f.checked || (f.type.startsWith('select-') && f.existing)) && consentField(f)) return 'consent';
  const s = words([...fieldNames(f), f.groupLabel].join(' '));
  if (payment.test(s)) return 'payment';
  if (secret.test(s)) return 'credentials';
  if (account.test(s) || /\busername\b/i.test(f.autocomplete)) return 'account';
  if (f.checked && destructive.test(s)) return 'destructive';
  if (admin.test(s)) return 'privileged';
  if ((f.type !== 'checkbox' || f.checked) && communication.test(s)) return 'communication';
  for (const option of f.options) {
    if (!option.selected) continue;
    const value = words(option.label + ' ' + option.value);
    if (consent.test(value)) return 'consent';
    const problem = risk(value);
    if (problem) return problem;
  }
}

function buttonRisk(button: Submitter): SensitiveDetail | undefined {
  if (button.type === 'reset' || button.method === 'delete') return 'destructive';
  const action = hints(button);
  return risk(action) ?? (consent.test(action) ? 'consent' : button.unsafe ? 'external-target' : undefined);
}
/** Only a positive creation label may replace a disabled prompt after input. */
export function readyToCreate(button: Submitter): boolean {
  return (
    !button.disabled &&
    creation.test(words([button.label, button.signals[0]].join(' '))) &&
    !edit.test(hints(button)) &&
    !buttonRisk(button)
  );
}
export function filterField(f: Control): boolean {
  return f.type === 'search' || /^q$/i.test(f.name) || filter.test(words(fieldNames(f).join(' ')));
}
export function consentField(f: Control): boolean {
  return consent.test(words([...fieldNames(f), f.groupLabel].join(' ')));
}
export function unsafeChoice(label: string): boolean {
  const plain = words(label);
  return (
    !!risk(plain) ||
    consent.test(plain) ||
    /^(choose|select|please select|choisir|selectionner|veuillez choisir|choose one)( |$)/.test(plain) ||
    !plain
  );
}

export interface Target {
  surface: Surface;
  button: Submitter;
  editing: boolean;
  buttonEnter: boolean;
  fieldEnter: boolean;
}
export type Selection = { ok: true; target: Target } | FormFailure;

export function chooseTarget(surface: Surface): Selection {
  const fail = (reason: FormIssue): Selection => ({ ok: false, reason });
  const sensitive = (detail: SensitiveDetail): FormFailure => ({
    ok: false,
    reason: 'sensitive-action',
    detail,
  });
  const context = words(surface.hints.join(' '));
  const pagePath = words(surface.pagePath);
  if (surface.secretControl) return sensitive(surface.secretControl);
  if (surface.overrideMethod === 'delete') return sensitive('destructive');
  const contextRisk = risk(context);
  if (contextRisk) return sensitive(contextRisk);
  const routeRisk = risk(pagePath);
  if (routeRisk && routeRisk !== 'privileged') return sensitive(routeRisk);
  for (const field of surface.controls) {
    const problem = fieldRisk(field);
    if (problem) return sensitive(problem);
    if (field.type === 'file' && field.existing) return fail('unsupported-control');
  }
  const buttons = surface.submitters;
  if (!buttons.length) return fail('ambiguous-submit');
  const explicit = buttons.find((b) => b.explicit);
  const candidates = buttons.filter((b) => {
    const label = hints(b);
    if (filter.test(label) || passive.test(label)) return false;
    return b.native || creation.test(label) || edit.test(label);
  });
  const primary = explicit || (candidates.length === 1 ? candidates[0] : undefined);
  if (!primary) {
    const danger = buttons.map(buttonRisk).find(Boolean);
    if (danger) return sensitive(danger);
    return fail('ambiguous-submit');
  }
  const action = hints(primary);
  const danger = buttonRisk(primary);
  if (danger) return sensitive(danger);
  // A lone icon is not proof of save intent. An unlabelled input[type=submit]
  // is a special case: the browser supplies its localized submit label.
  if (
    !words(primary.label || primary.title) &&
    !creation.test(action) &&
    !edit.test(action) &&
    !(primary.tag === 'input' && primary.native)
  )
    return fail('ambiguous-submit');
  if (filter.test(action) || passive.test(action)) return fail('ambiguous-submit');
  const actionable = surface.controls.filter((c) => !c.disabled && !c.readonly);
  if (!actionable.length) return fail('no-form');
  if (actionable.every(filterField)) return fail('no-form');
  const editing =
    edit.test(action) ||
    edit.test(context) ||
    edit.test(pagePath) ||
    surface.recordId ||
    ['put', 'patch'].includes(primary.method) ||
    ['put', 'patch'].includes(surface.overrideMethod) ||
    surface.controls.some(
      (c) =>
        c.existing &&
        !(c.readonly && !c.name) &&
        ['text', 'email', 'tel', 'url', 'search', 'textarea'].includes(c.type),
    );
  const buttonEnter =
    primary.tag === 'button' || (primary.tag === 'input' && ['submit', 'button'].includes(primary.type));
  const fieldEnter = surface.native && primary.native && surface.defaultSubmitter === primary.selector;
  return { ok: true, target: { surface, button: primary, editing, buttonEnter, fieldEnter } };
}

export function chooseSurface(surfaces: Surface[]): Selection {
  const choices = surfaces.map(chooseTarget);
  const valid = choices.filter((r): r is Selection & { ok: true } => r.ok);
  const fresh = valid.filter((r) => !r.target.editing);
  if (fresh.length === 1) return fresh[0];
  if (valid.length === 1) return valid[0];
  if (valid.length > 1) return { ok: false, reason: 'multiple-forms' };
  return (
    choices.find((r) => !r.ok && r.reason === 'sensitive-action') ??
    choices.find((r) => !r.ok && r.reason !== 'no-form') ?? { ok: false, reason: 'no-form' }
  );
}
