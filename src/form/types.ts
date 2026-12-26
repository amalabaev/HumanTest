import type { Locator } from 'playwright';

/** All locators, labels and values in this module stay in memory, not in reports. */
export type Gesture = 'click' | 'type' | 'enter-field' | 'enter-button';
export type FieldKind =
  | 'email'
  | 'name'
  | 'first'
  | 'last'
  | 'title'
  | 'author'
  | 'publisher'
  | 'company'
  | 'phone'
  | 'city'
  | 'postal'
  | 'address'
  | 'note'
  | 'number'
  | 'date'
  | 'url'
  | 'text'
  | 'choice'
  | 'boolean';
export interface ExpectedField {
  /** Stable local key e.g. f1, f2, not user-visible text. */
  key: string;
  /** Candidate schema names inferred from field attributes and labels. */
  aliases: string[];
  /** Accessible label, kept distinct from placeholders and inferred aliases. */
  controlLabel?: string;
  kind: FieldKind;
  /** The intended value, before browser formatting. */
  value: string;
  /** Other known renderings of the same choice, for example an option label. */
  displayValues?: string[];
  /** True when sufficiently distinctive to bind the read result to this run. */
  distinctive: boolean;
}
export interface PlannedField extends ExpectedField {
  locator: Locator;
  /** Repeated input for browser validation, not a second persisted column. */
  confirmation?: true;
  /** False for dropdowns, multi-line fields and nonstandard controls. */
  canPressEnter: boolean;
  canType: boolean;
}
export interface FormPlan {
  fields: PlannedField[];
  /** Visible named data controls sent with defaults, outside our comparisons. */
  unchecked?: number;
  scope: Locator;
  button: Locator;
  /** Enter targets one eligible field. typeIndex ranks the most specific
   * field for planning. A typing trial types every canType field. */
  enterIndex: number | null;
  typeIndex: number | null;
  /** Permission to press Enter on the primary button. */
  buttonEnter: boolean;
  /** True if intent appears to modify an existing record. Don't write without explicit scope. */
  editing: boolean;
}
export interface FormOptions {
  /** Unique lowercase alphanumeric suffix. */
  token: string;
  /** Optional human selectors; default is automatic. */
  form?: string;
  submit?: string;
  /** One-based form number in document order, only if needed. */
  index?: number;
}
export type FormIssue =
  | 'no-form'
  | 'multiple-forms'
  | 'ambiguous-submit'
  | 'sensitive-action'
  | 'unsupported-control'
  | 'required-input'
  | 'ambiguous-gesture'
  | 'validation-failed'
  | 'changed-form';
/** Safe reason codes only. Never copy page labels, values or URLs into diagnostics. */
export type SensitiveDetail =
  | 'account'
  | 'communication'
  | 'payment'
  | 'destructive'
  | 'external-target'
  | 'privileged'
  | 'credentials'
  | 'consent'
  | 'editing';
export interface FormFailure {
  ok: false;
  reason: FormIssue;
  detail?: SensitiveDetail;
}
export type FormResult = { ok: true; plan: FormPlan } | FormFailure;
export type Performed = { ok: true } | FormFailure;
