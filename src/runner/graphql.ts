import { parse } from 'graphql/language/parser';
import { visit } from 'graphql/language/visitor';
import type { DirectiveNode, FragmentDefinitionNode, SelectionSetNode } from 'graphql/language/ast';
import { asRecord, parseBody } from '../evidence/json';

/** One step in the observed selection tree. Only response names address JSON.
 * Only schema names identify resources and fields. No argument values survive. */
export interface GraphField {
  name: string;
  response: string;
  partial: boolean;
  fields: GraphField[];
}

export interface Operation {
  type: 'query' | 'mutation' | 'other';
  name: string;
  /** Aggregate hint. A sibling's argument does not restrict every collection. */
  partial: boolean;
  roots: string[];
  paths: GraphField[];
}

const unknown: Operation = { type: 'other', name: '', partial: true, roots: [], paths: [] };
const riskyAction =
  /(?:^|_)(?:create|add|insert|put|upsert|submit|delete|destroy|clear|send|remove|update|checkout|refund|payment|charge|transfer|mutation|login|logout|password|register|notify|secret|token|grant|revoke|publish|reset|write|upload|invite|deactivate|save)(?:_|$)/i;
const sensitiveVariable =
  /(?:secret|authorization|token|password|cookie|credential|api_?key|payment|credit_?card|file_?upload|private_?key|otp)/i;

function isPrivate(v: unknown, depth = 0): boolean {
  if (depth > 6) return true;
  if (Array.isArray(v)) return v.length > 50 || v.some((x) => isPrivate(x, depth + 1));
  return (
    asRecord(v) &&
    Object.entries(v).some(([name, item]) => sensitiveVariable.test(name) || isPrivate(item, depth + 1))
  );
}

function unsafeRead(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2');
  return (
    (name.startsWith('__') && name !== '__typename') || riskyAction.test(words) || sensitiveVariable.test(name)
  );
}

/** Restrict replay to a single query actually issued by the app. Never split
 * a document, pick an operation out of a batch, or reconstruct a query. */
export function graphOperation(body?: Buffer | string | null): Operation {
  if (!body || body.length > 64_000) return unknown;
  const item = parseBody(body);
  if (
    !asRecord(item) ||
    typeof item.query !== 'string' ||
    (item.variables != null && (!asRecord(item.variables) || isPrivate(item.variables))) ||
    Object.keys(item).some((k) => !['query', 'variables', 'operationName'].includes(k))
  )
    return unknown;
  try {
    const doc = parse(item.query, { maxTokens: 2600, noLocation: true });
    const ops = doc.definitions.filter((d) => d.kind === 'OperationDefinition');
    if (ops.length !== 1) return unknown;
    const [op] = ops,
      name = op.name?.value || '';
    if (op.operation === 'subscription' || (item.operationName != null && item.operationName !== name))
      return unknown;

    const fragments = new Map<string, FragmentDefinitionNode>();
    for (const def of doc.definitions) {
      if (def.kind === 'OperationDefinition') continue;
      if (def.kind !== 'FragmentDefinition' || fragments.has(def.name.value)) return unknown;
      fragments.set(def.name.value, def);
    }
    // Check the entire submitted document, including fragments and skipped
    // fields. An alias cannot hide an action, a secret, or schema introspection.
    const read = op.operation === 'query';
    let blocked = false;
    visit(doc, {
      Field(node) {
        const key = node.name.value,
          response = node.alias?.value || key;
        if (key.length > 125 || response.length > 125 || (read && unsafeRead(key))) blocked = true;
      },
      Directive(node) {
        if (read && unsafeRead(node.name.value)) blocked = true;
      },
      Variable(node) {
        if (sensitiveVariable.test(node.name.value)) blocked = true;
      },
      Argument(node) {
        if (read && sensitiveVariable.test(node.name.value)) blocked = true;
      },
      ObjectField(node) {
        if (read && sensitiveVariable.test(node.name.value)) blocked = true;
      },
    });
    if (blocked) return unknown;

    const variables = asRecord(item.variables) ? item.variables : {};
    const flags = new Map<string, unknown>();
    for (const def of op.variableDefinitions ?? []) {
      const key = def.variable.name.value;
      if (flags.has(key)) return unknown;
      flags.set(
        key,
        Object.hasOwn(variables, key)
          ? variables[key]
          : def.defaultValue?.kind === 'BooleanValue'
            ? def.defaultValue.value
            : undefined,
      );
    }
    function condition(directives: readonly DirectiveNode[] = []): 'include' | 'skip' | 'partial' {
      let uncertain = false;
      for (const dir of directives) {
        const type = dir.name.value;
        if (type !== 'skip' && type !== 'include') {
          uncertain = true;
          continue;
        }
        const arg = dir.arguments?.find((a) => a.name.value === 'if')?.value;
        const flag =
          arg?.kind === 'Variable'
            ? flags.get(arg.name.value)
            : arg?.kind === 'BooleanValue'
              ? arg.value
              : undefined;
        if (typeof flag !== 'boolean') uncertain = true;
        else if (flag === (type === 'skip')) return 'skip';
      }
      return uncertain ? 'partial' : 'include';
    }

    // Spreads share their parent's response path. Bound the expanded tree as
    // well as the source document, so cycles and repeated spreads cannot grow.
    let remaining = 1200,
      partial = false;
    const paths: GraphField[] = [];
    function expand(set: SelectionSetNode, fields: GraphField[], inherited: boolean, depth: number): boolean {
      if (depth > 12) return false;
      for (const sel of set.selections) {
        if (--remaining < 0) return false;
        const gate = condition(sel.directives);
        if (gate === 'skip') continue;
        const limited = inherited || gate === 'partial';
        if (sel.kind !== 'Field') {
          const fragment = sel.kind === 'InlineFragment' ? sel : fragments.get(sel.name.value);
          if (!fragment) return false;
          const state = condition(fragment.directives);
          if (
            state !== 'skip' &&
            !expand(fragment.selectionSet, fields, limited || state === 'partial', depth + 1)
          )
            return false;
          continue;
        }
        const key = sel.name.value,
          response = sel.alias?.value || key;
        let field = fields.find((f) => f.response === response);
        if (field && field.name !== key) return false;
        if (!field) {
          field = { name: key, response, partial: false, fields: [] };
          fields.push(field);
        }
        // Without the schema no argument, even a literal boolean or a custom
        // variable, can be proved to preserve the complete result set.
        field.partial ||= limited || (read && !!sel.arguments?.length);
        partial ||= field.partial;
        if (sel.selectionSet && !expand(sel.selectionSet, field.fields, field.partial, depth + 1)) return false;
      }
      return true;
    }
    const gate = condition(op.directives);
    if (gate === 'skip' || !expand(op.selectionSet, paths, gate === 'partial', 0) || !paths.length)
      return unknown;
    return { type: op.operation, name, partial, roots: paths.map((field) => field.name), paths };
  } catch {
    return unknown;
  }
}
