import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { VERSION } from '../core/types';
import { auditEvidence, compareEvidence } from '../review/analyze';
import type { ReviewResult } from '../review/types';
import { renderReviewText } from '../review/text';
import { AttachmentError, readAttachment, type AttachmentOptions } from './attachment';
import { handleMcp } from './transport';

// The four file fields and exactly these two required properties are part of
// the ChatGPT file parameter contract. Never ask a model for a file path or URL.
const attachment = z.strictObject({
  download_url: z.string().min(1).max(8192),
  file_id: z.string().min(1).max(256),
  mime_type: z.string().max(128).optional(),
  file_name: z.string().max(255).optional(),
});
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

async function reply(locale: unknown, run: () => Promise<ReviewResult>) {
  try {
    const result = await run();
    const lang = typeof locale === 'string' && /^fr(?:-|$)/i.test(locale) ? 'fr' : 'en';
    return {
      content: [{ type: 'text' as const, text: renderReviewText(result, lang, 'mcp') }],
      structuredContent: { ...result },
    };
  } catch (error) {
    const code = error instanceof AttachmentError ? error.code : 'service-error';
    return { isError: true, content: [{ type: 'text' as const, text: code }], structuredContent: { code } };
  }
}

/** No runner, filesystem, project-discovery or database adapter is reachable here. */
export function createRemote(options: AttachmentOptions = {}) {
  const server = new McpServer(
    { name: 'humantest', title: 'HumanTest', version: VERSION },
    {
      capabilities: { tools: { listChanged: false } },
      logger: {},
    },
  );
  server.registerTool(
    'audit_save_evidence',
    {
      title: 'Audit saved form data',
      description:
        'Analyze one user-selected HumanTest evidence-v1 JSON export (up to 512 KiB) for field mismatches, duplicate records, coverage gaps and retry risk after a failed write. This reads the selected export only. It cannot inspect a site, run tests, or open a private checkpoint.',
      inputSchema: z.strictObject({
        file: attachment.describe('HumanTest evidence export selected by the user.'),
      }),
      annotations,
      _meta: { 'openai/fileParams': ['file'] },
    },
    ({ file }, ctx) =>
      reply(ctx.mcpReq._meta?.['openai/locale'], async () =>
        auditEvidence(await readAttachment(file, { ...options, signal: ctx.mcpReq.signal })),
      ),
  );
  server.registerTool(
    'compare_save_evidence',
    {
      title: 'Compare form test evidence',
      description:
        'Compare two user-selected HumanTest evidence-v1 JSON exports (up to 512 KiB each) in baseline then candidate order. Identify observed fixes, regressions, removed gestures or weaker checks. A correction requires the user to confirm the same scenario. Reads the selected files without visiting the application or changing data.',
      inputSchema: z.strictObject({
        before: attachment.describe('Baseline export before the change.'),
        after: attachment.describe('Candidate export after the change.'),
        sameScenario: z
          .boolean()
          .describe('True only if the user confirmed the same form and test scenario. Use false when unknown.'),
      }),
      annotations,
      _meta: { 'openai/fileParams': ['before', 'after'] },
    },
    ({ before, after, sameScenario }, ctx) =>
      reply(ctx.mcpReq._meta?.['openai/locale'], async () => {
        const ctl = new AbortController();
        const stop = () => ctl.abort();
        const signal = ctx.mcpReq.signal;
        if (signal.aborted) stop();
        signal.addEventListener('abort', stop, { once: true });
        try {
          const [a, b] = await Promise.all(
            [before, after].map((file) => readAttachment(file, { ...options, signal: ctl.signal })),
          );
          return compareEvidence(a, b, { sameScenario });
        } finally {
          signal.removeEventListener('abort', stop);
          ctl.abort();
        }
      }),
  );
  return server;
}

export function remoteRequest(request: Request, options: Omit<AttachmentOptions, 'signal'> = {}) {
  return handleMcp(request, () => createRemote(options));
}
