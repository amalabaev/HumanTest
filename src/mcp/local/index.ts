import { McpServer, SERVER_INFO_META_KEY } from '@modelcontextprotocol/server';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { supportedNode } from '../../cli/runtime';
import { VERSION, type Language } from '../../core/types';
import { type Engine, localEngine } from './engine';
import { type Config, configure, LocalError, messages } from './state';
import { type CheckResult, describe, errorText } from './text';
import { workflow } from './workflow';

const help = [
  'HumanTest ' + VERSION + ' · local MCP server over stdio · Node 22.13+',
  '',
  'node mcp-local.cjs [--project DIRECTORY] [--url LOOPBACK_URL]',
  '                   [--allow-test-data] [--allow-test-sqlite]',
  '',
  'Use only a trusted, disposable test app. Start the app and prepare HumanTest',
  'with Chromium separately. This server never installs or starts your app.',
  'Without --url, discover one local form in --project or the working directory.',
  'With --url, only an explicit --project grants local source access.',
  '',
  'plan_form_check previews the form and saves a private 10-minute plan.',
  '--allow-test-data permits start_form_check to create real synthetic records.',
  'Each plan can start one campaign. Records remain in the app. A campaign can',
  'continue after disconnect. Poll get_check_result using the returned runId.',
  'If the outcome is uncertain, inspect the existing records before any new run.',
  'recheck_records reads the same records without resubmitting. SQLite lookup',
  'also requires --project, --allow-test-sqlite and an explicit sqlite request.',
  '',
  'Keep HUMANTEST_MCP_HOME private and outside the project. Default ~/.humantest/mcp.',
  'Find report.html and report.json under <runId>/claim/check/. Keep the private',
  'checkpoint local. Delete the run folder only when finished with the campaign.',
].join('\n');

function failure(code: keyof typeof messages, language: Language = 'en') {
  return {
    isError: true,
    structuredContent: { code },
    content: [{ type: 'text' as const, text: errorText(code, language) }],
  };
}

async function reply(locale: unknown, operation: () => Promise<CheckResult>) {
  const lang = typeof locale === 'string' && /^fr(?:-|$)/i.test(locale) ? 'fr' : 'en';
  try {
    const result = await operation();
    return {
      content: [{ type: 'text' as const, text: describe(result, lang) }],
      structuredContent: { ...result },
    };
  } catch (e) {
    return failure(e instanceof LocalError ? e.code : 'local-error', lang);
  }
}

const planId = z
  .string()
  .regex(/^plan_[a-f0-9]{32}$/)
  .describe('The opaque ID returned by plan_form_check.');
const runId = z
  .string()
  .regex(/^run_[a-f0-9]{32}$/)
  .describe('The opaque ID returned by start_form_check.');
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function createLocal(config: Config, engine: Engine = localEngine(config)) {
  const checks = workflow(config, engine);
  const server = new McpServer(
    { name: 'humantest-local', title: 'HumanTest Local', version: VERSION },
    { capabilities: { tools: { listChanged: false } }, logger: {} },
  );
  server.registerTool(
    'plan_form_check',
    {
      title: 'Preview a local form check',
      description:
        'Inspect the operator-selected form without submitting it. Save a private 10-minute plan and show the proposed gestures, field categories, attempt count and permissions.',
      inputSchema: z.strictObject({}),
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
    },
    (_args, ctx) => reply(ctx.mcpReq._meta?.['openai/locale'], () => checks.plan(ctx.mcpReq.signal)),
  );
  server.registerTool(
    'start_form_check',
    {
      title: 'Start a synthetic form check',
      description:
        'Use only on an authorized disposable app. Create real test records that remain in the app. A plan starts at most one campaign, even across reconnects. Poll get_check_result with its runId.',
      inputSchema: z.strictObject({ planId }),
      annotations: { ...readOnly, readOnlyHint: false, destructiveHint: true },
    },
    ({ planId }, ctx) =>
      reply(ctx.mcpReq._meta?.['openai/locale'], () => checks.start(planId, ctx.mcpReq.signal)),
  );
  server.registerTool(
    'get_check_result',
    {
      title: 'Read the local check result',
      description:
        'Read an existing campaign without visiting the app. Poll running campaigns every few seconds. For uncertain outcomes, inspect existing records before creating another plan. Completed means evidence is available, even if tests failed.',
      inputSchema: z.strictObject({ runId }),
      annotations: readOnly,
    },
    ({ runId }, ctx) => reply(ctx.mcpReq._meta?.['openai/locale'], () => checks.get(runId)),
  );
  server.registerTool(
    'recheck_records',
    {
      title: 'Read saved records again',
      description:
        'Read existing records in a fresh session without resubmitting. The default uses the web app. SQLite requires separate operator authorization and a test project. A first database lookup cannot establish a pre-write baseline.',
      inputSchema: z.strictObject({
        runId,
        sqlite: z
          .boolean()
          .optional()
          .describe('Use the authorized local SQLite test database for this readback only.'),
      }),
      annotations: readOnly,
    },
    ({ runId, sqlite }, ctx) =>
      reply(ctx.mcpReq._meta?.['openai/locale'], () => checks.recheck(runId, sqlite, ctx.mcpReq.signal)),
  );
  return server;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** SDK validation failures may echo an unrecognized property or tool name.
 * Preserve the protocol envelope and send only stable, public diagnostics. */
export class PrivateStdio extends StdioServerTransport {
  override send(message: Parameters<StdioServerTransport['send']>[0]) {
    if ('error' in message) {
      const { code, data } = message.error;
      const requested = object(data) ? data.requested : undefined;
      const versions =
        code === -32022
          ? {
              supported: ['2026-07-28'],
              requested:
                typeof requested === 'string' && /^\d{4}-\d\d-\d\d$/.test(requested) ? requested : 'unknown',
            }
          : undefined;
      return super.send({
        ...message,
        error: {
          code,
          message: versions ? 'Unsupported protocol version' : 'Request rejected',
          ...(versions ? { data: versions } : {}),
        },
      });
    }
    if ('result' in message && object(message.result) && message.result.isError) {
      const result = message.result;
      const code = object(result.structuredContent) ? result.structuredContent.code : undefined;
      const info = object(result._meta) ? result._meta[SERVER_INFO_META_KEY] : undefined;
      const known =
        typeof code === 'string' && Object.hasOwn(messages, code)
          ? (code as keyof typeof messages)
          : 'invalid-input';
      // Only preserve French when it matches our fixed translation exactly.
      // The original contents, including SDK validation errors, never pass through.
      const first = Array.isArray(result.content) ? result.content[0] : undefined;
      const lang = object(first) && first.text === errorText(known, 'fr') ? 'fr' : 'en';
      return super.send({
        ...message,
        result: {
          ...failure(known, lang),
          ...(result.resultType === 'complete' ? { resultType: 'complete' } : {}),
          ...(info ? { _meta: { [SERVER_INFO_META_KEY]: info } } : {}),
        },
      });
    }
    return super.send(message);
  }
}

async function main(args: string[]) {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(help + '\n');
    return;
  }
  if (!supportedNode()) throw new LocalError('runtime-missing');
  const config = await configure(args, process.env.HUMANTEST_MCP_HOME);
  serveStdio(() => createLocal(config), {
    transport: new PrivateStdio(process.stdin, process.stdout, { maxBufferSize: 64 * 1024 }),
    onerror: () => {},
  });
}

if (require.main === module)
  void main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(
      'HumanTest · ' + (e instanceof LocalError ? messages[e.code] : messages['bad-config']) + '\n',
    );
    process.exitCode = 1;
  });
