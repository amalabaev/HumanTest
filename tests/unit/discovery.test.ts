import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { discoverProject, type Hint } from '../../src/discovery';

const values = (hints: Hint[]) => hints.map((h) => h.value);

test('OpenAPI and Swagger infer safe, literal relative list operations only', async (t) => {
  const list = { type: 'array', items: { type: 'string' } };
  const responses = (schema: object) => ({ '200': { content: { 'application/json': { schema } } } });
  const GET = { operationId: 'getPostsAsync', responses: responses(list) };
  const root = await fixture(t, {
    'api/openapi.json': JSON.stringify(
      {
        openapi: '3.1.0',
        servers: [{ url: '/api/v1/' }],
        paths: {
          '/posts': { get: GET },
          '/contacts/all': { get: { responses: responses({ $ref: '#/components/schemas/Contacts' }) } },
          '/labels': {
            get: { ...GET, security: [], parameters: [{ in: 'query', name: 'sort', required: false }] },
          },
          '/news': { get: GET },
          '/comments': { get: { ...GET, deprecated: true } },
          '/favorites': { get: { ...GET, requestBody: {} } },
          '/tasks': { get: { ...GET, operationId: 'synchronizeTasks' } },
          '/cows': { get: { ...GET, operationId: 'invalidateAllCows' } },
          '/items': { get: { ...GET, operationId: 'items_CLEAR' } },
          '/orders': { get: { ...GET, operationId: 'APIresetOrders', security: [{ oauth: [] }] } },
          '/purchases': { get: GET },
          '/logs': { get: GET },
          '/projects': { get: { ...GET, parameters: [{ in: 'query', required: true }] } },
          '/rooms': { get: { ...GET, parameters: [{ $ref: '#/components/parameters/page' }] } },
          '/cars': { get: GET, parameters: [{ in: 'header' }] },
          '/albums': {
            get: { responses: responses({ type: 'object', properties: { name: { type: 'string' } } }) },
          },
          '/archives': { get: { responses: responses({ $ref: 'https://example.invalid/private.json' }) } },
          '/messages': { post: GET },
          '/people': { post: GET },
          '/goods': { get: { ...GET, servers: [{ url: '/alternate' }] } },
          '/parcels': { get: GET, servers: [] },
          '/workspaces/{id}/lists': { get: GET },
          '/areas?filter=test': { get: GET },
        },
        components: {
          schemas: {
            Contacts: { properties: { results: { $ref: '#/components/schemas/ContactsPage' } } },
            ContactsPage: list,
          },
        },
      },
      null,
      2,
    ),
    'swagger.json': JSON.stringify({
      swagger: '2.0',
      basePath: '/api',
      paths: {
        '/attendees': { get: { responses: { 200: { schema: { $ref: '#/definitions/Rows' } } } } },
      },
      definitions: { Rows: list },
    }),
  });
  const hints = await discoverProject(root);
  assert.deepEqual(values(hints.reads).sort(), [
    '/api/attendees',
    '/api/v1/contacts/all',
    '/api/v1/labels',
    '/api/v1/posts',
  ]);
  assert.ok(hints.reads.every((r) => r.score >= 88 && r.kind === 'openapi.GET'));
  assert.equal(hints.bases.length, 0);
  assert.equal(hints.pages.length, 0);
  assert.equal(hints.truncated, false);
});

test('no host, authentication, path substitution or arbitrary JSON from API descriptions', async (t) => {
  const paths = { '/contacts': { get: { responses: { 200: { schema: { type: 'array' } } } } } };
  const invalid = [
    { openapi: '3.0.3', servers: [{ url: 'https://example.invalid/api' }] },
    { openapi: '3.0.3', servers: [{ url: 'http://localhost:5600/' }] },
    { openapi: '3.0.3', servers: [{ url: '//' }] },
    { openapi: '3.1.1', servers: [{ url: 'api' }] },
    { openapi: '3.1.0', servers: [{ url: '/{version}' }] },
    { openapi: '3.1.0', servers: [{ url: '/api' }, { url: '/rest' }] },
    { openapi: '3.0.3', security: [{ bearer: [] }] },
    { swagger: '2.0', host: 'localhost:6100' },
    { swagger: '2.0', basePath: '//evil.invalid' },
    { swagger: '2.0', basePath: '/', openapi: '3.1.1' },
    { swagger: '2.0', schemes: ['http'] },
    {},
  ];
  const files = Object.fromEntries(
    invalid.map((v, i) => ['api' + i + '/openapi.json', JSON.stringify({ ...v, paths })]),
  );
  files['random.json'] = JSON.stringify({ swagger: '2.0', paths });
  const hints = await discoverProject(await fixture(t, files));
  assert.deepEqual(hints.reads, []);
  assert.deepEqual(hints.bases, []);
  assert.equal(hints.scanned, invalid.length);
});

test('server read candidates require static GET exports or actual imported framework registrations', async (t) => {
  const root = await fixture(t, {
    'web/app/(public)/api/contacts/route.ts': 'export async function GET() { throw Error("not executed") }',
    'web/app/api/resources/route.ts': 'export const POST = () => null',
    'web/app/api/[section]/route.ts': 'export function GET(){}',
    'svelte/src/routes/api/orders/+server.ts': 'export const GET = async () => null',
    'server.ts': [
      "import appFrom from 'express';",
      'const app = appFrom();',
      "app.get('/api/products', handler);",
      "app.get('/api/delete', handler);",
      "app.get('/api/articles/:id', handler);",
      "app.get('/catalog/new', showForm);",
      "app.listen(3489,'127.0.0.1');",
      "throw Error('never execute the server')",
    ].join('\n'),
    'data.cjs':
      "const make=require('fastify'); const api=make();api.get('/api/notes', list);api.listen({host:'localhost',port:4440});",
    'content.js': "import {Hono as Router} from 'hono';const site=new Router();site.get('/api/pages',list);",
    'shadow.js': "import exp from 'express';const api=exp();function f(api){};api.get('/api/others',list);",
    'only-post.cjs': "const app=require('express')();app.post('/api/batches',list);",
    'wrong.cjs': "const app=require('unknown')();app.get('/api/things',list);",
    'fake.cjs': "const app=express();app.get('/api/fakes',list);",
  });
  const found = await discoverProject(root);
  assert.equal(found.truncated, false);
  assert.deepEqual(values(found.bases), ['http://127.0.0.1:3489']);
  assert.deepEqual(values(found.pages), ['/catalog/new']);
  assert.deepEqual(values(found.reads).sort(), [
    '/api/contacts',
    '/api/notes',
    '/api/orders',
    '/api/pages',
    '/api/products',
  ]);
  assert.equal(found.reads.find((r) => r.value === '/api/products')?.line, 3);
});

test('no inferred port from framework defaults, endpoints that are APIs only, dynamic hosts or remote hosts', async (t) => {
  const root = await fixture(t, {
    'a.cjs': "const app=require('express')();app.get('/',form);app.listen(3400);",
    'b.ts':
      "import fastify from 'fastify'; const a=fastify();a.get('/tasks/new',page);a.listen({host:'0.0.0.0',port:3450});",
    'c.js':
      "const exp=require('express');const api=exp();api.get('/api/products',json);api.listen(3200,'localhost');",
    'd.js':
      "import express from 'express';const x=express();x.get('/create',form);x.listen(process.env.PORT,'127.0.0.1');",
  });
  const hints = await discoverProject(root);
  assert.deepEqual(hints.bases, []);
  assert.deepEqual(values(hints.reads), ['/api/products']);
});
async function fixture(t: TestContext, files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'ht-discovery-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  for (const [name, contents] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  return root;
}

test('finds a Playwright base, explicit relative navigation and collection reads without running files', async (t) => {
  const root = await fixture(t, {
    'playwright.config.ts': [
      "import { defineConfig } from '@playwright/test';",
      "require('node:fs').writeFileSync(__dirname + '/executed.txt', 'never');",
      'export default defineConfig({',
      "  use: { baseURL: 'http://localhost:3100' },",
      "  webServer: { command: 'never run', url:'http://127.0.0.1:3333/' }",
      '});',
    ].join('\n'),
    'e2e/create.spec.ts': [
      "import { test } from '@playwright/test';",
      "test('create a contact', async ({page, request})=>{",
      "  await page.goto('/contacts/new');",
      "  await page.locator('#name').fill('Sample');",
      "  const users = await request.get('/api/contacts');",
      '});',
    ].join('\n'),
    'src/contacts.ts': "const records = await fetch('/api/contacts');",
    'package.json': JSON.stringify({ scripts: { dev: 'vite --port 5174' } }),
  });
  const h = await discoverProject(root);
  assert.equal(h.truncated, false);
  assert.equal(h.scanned, 4);
  assert.deepEqual(values(h.bases), [
    'http://localhost:3100',
    'http://127.0.0.1:3333',
    'http://localhost:5174',
  ]);
  assert.deepEqual(h.bases[0], {
    value: 'http://localhost:3100',
    file: 'playwright.config.ts',
    line: 4,
    kind: 'playwright.baseURL',
    score: 100,
  });
  assert.deepEqual(h.pages, [
    { value: '/contacts/new', file: 'e2e/create.spec.ts', line: 3, kind: 'playwright.goto', score: 100 },
  ]);
  assert.deepEqual(h.reads, [
    { value: '/api/contacts', file: 'e2e/create.spec.ts', line: 5, kind: 'playwright.request.get', score: 96 },
  ]);
  assert.deepEqual(h.specs, ['e2e/create.spec.ts']);
  assert.ok(!JSON.stringify(h).includes(root));
  await assert.rejects(access(join(root, 'executed.txt')));
});

test('resolves CJS, named configuration exports and literal fallback without reading environment variables', async (t) => {
  const root = await fixture(t, {
    'playwright.config.cjs': "const baseURL = 'http://127.0.0.1:5173'; module.exports = {use:{baseURL}};",
    'ui/playwright.config.mts': [
      'const envConfig: PlaywrightTestConfig = {',
      "  use:{baseURL: process.env.HOST_BASE ?? 'https://localhost:9999/contacts'},",
      "  projects:[{use:{baseURL:'https://[::1]:4040'}}],",
      "  webServer:[{port:3001},{url:'https://remote.invalid'}]",
      '};export default envConfig;',
    ].join('\n'),
    'ui/e2e/home.spec.js': "test('visit', async({page}) => await page.goto('http://127.0.0.1:5173/'));",
  });
  const h = await discoverProject(root);
  assert.deepEqual(values(h.bases), [
    'http://127.0.0.1:5173',
    'https://[::1]:4040',
    'http://localhost:3001',
    'https://localhost:9999',
  ]);
  assert.equal(h.bases[3].score < 90, true);
  assert.deepEqual(values(h.pages), ['/', '/contacts']);
  assert.deepEqual(h.specs, ['ui/e2e/home.spec.js']);
});

test('recognizes dev configuration and flags, never guesses a framework default port', async (t) => {
  const root = await fixture(t, {
    'src/vite.config.ts':
      "export default defineConfig(()=>({server:{port:8001, host:'127.0.0.1'},preview:{port:8002}}))",
    'vue/vue.config.js': 'module.exports = {devServer:{port:8003,https:true}}',
    'angular.json': JSON.stringify({
      projects: { app: { architect: { serve: { options: { port: 8004 } } } } },
    }),
    'client/package.json': JSON.stringify({
      scripts: {
        dev: 'next dev -p 8005 -H localhost',
        start: 'cross-env PORT=8006 react-scripts start',
        serve: 'ng serve --port=8007',
        preview: 'vite preview --port 8008',
      },
    }),
    'spa/package.json': JSON.stringify({
      scripts: { dev: 'vite', start: 'next start', serve: 'vue-cli-service serve', other: 'vite --port 8009' },
    }),
    'nuxt.config.ts': 'export default defineNuxtConfig({devServer:{port:8010}})',
  });
  const h = await discoverProject(root);
  assert.deepEqual(
    values(h.bases).sort(),
    [
      'http://127.0.0.1:8001',
      'http://localhost:8002',
      'https://localhost:8003',
      'http://localhost:8004',
      'http://localhost:8005',
      'http://localhost:8006',
      'http://localhost:8007',
      'http://localhost:8008',
      'http://localhost:8010',
    ].sort(),
  );
  assert.ok(h.bases.every((b) => b.score < 90));
  assert.equal(h.truncated, false);
});

test('Cypress contributes known pages and bases without qualifying as a Playwright spec', async (t) => {
  const root = await fixture(t, {
    'cypress.config.ts':
      "export default defineConfig({e2e:{baseUrl:'http://localhost:5300'},component:{baseUrl:'http://localhost:5400'}})",
    'cypress/e2e/create.cy.ts': [
      "it('create',()=>{",
      "  cy.visit('/items/new');",
      "  cy.visit('https://invalid.test/people/new');",
      "  cy.visit('/ignored/new',{method:'post'});",
      "  cy.visit('/other/new',{qs:{id:2}});",
      "  cy.request('POST','/api/items',{});",
      '});',
    ].join('\n'),
    'cypress/integration/foo.spec.js': "it('ordinary',()=>cy.visit('http://127.0.0.1:5500/'))",
    'src/dead-code.js': "cy.visit('/not-a-cypress-test/new')",
  });
  const h = await discoverProject(root);
  assert.deepEqual(values(h.bases), ['http://localhost:5300', 'http://127.0.0.1:5500']);
  assert.deepEqual(values(h.pages), ['/items/new', '/']);
  assert.ok(h.pages.every((p) => p.kind === 'cypress.visit'));
  assert.deepEqual(h.specs, []);
  assert.deepEqual(h.reads, []);
});

test('a constant decimal port can establish an origin without evaluating a URL expression', async (t) => {
  const root = await fixture(t, {
    'playwright.config.ts': [
      'const port = 7111 as const;',
      'const fallback = process.env.PORT;',
      'export default defineConfig({use:{baseURL:\x60http://localhost:\x24{port}/\x60},',
      'webServer:[{url:\x60http://localhost:\x24{fallback}/ready\x60},',
      '{url:\x60http://localhost:\x24{port}0\x60}]});',
    ].join('\n'),
    'e2e/forms.spec.ts': [
      "const port = '7222';",
      "const path = 'items';",
      'page.goto(\x60http://127.0.0.1:\x24{port}/entries/new\x60);',
      'page.goto(\x60http://127.0.0.1:7333/\x24{path}/add\x60);',
      'fetch(\x60/api/\x24{path}\x60);',
    ].join('\n'),
  });
  const h = await discoverProject(root);
  assert.equal(h.truncated, false);
  assert.deepEqual(values(h.bases), ['http://localhost:7111', 'http://127.0.0.1:7222']);
  assert.deepEqual(values(h.pages), ['/entries/new']);
  assert.deepEqual(h.reads, []);
});

test('real app hints outrank Playwright configs and requests confined to examples or fixtures', async (t) => {
  const root = await fixture(t, {
    'package.json': JSON.stringify({ scripts: { dev: 'vite --port 5000' } }),
    'examples/app/playwright.config.ts': "export default {use:{baseURL:'http://localhost:5001'}}",
    'examples/e2e/add.spec.ts':
      "import {test} from '@playwright/test';test('demo',async({page,request})=>{await page.goto('/demo/new');await request.get('/api/entries')})",
    'test/fixtures/mock.spec.ts':
      "import {test} from '@playwright/test';test('fixture',async({page})=>{await page.goto('/mock/new')})",
    'src/client.js': "fetch('/api/entries')",
    'src/app/tasks/page.tsx': 'export default () => <form />',
    'tests/real.spec.ts':
      "import {test} from '@playwright/test';test('real',async({page})=>{await page.goto('/real/new')})",
  });
  const h = await discoverProject(root);
  assert.deepEqual(values(h.bases), ['http://localhost:5000', 'http://localhost:5001']);
  assert.deepEqual(values(h.pages), ['/real/new', '/tasks', '/demo/new', '/mock/new']);
  assert.equal(h.specs[0], 'tests/real.spec.ts');
  assert.equal(h.reads[0].file, 'src/client.js');
});

test('keeps readiness addresses out of page and read choices and favors a root config over an equally ranked nested config', async (t) => {
  const root = await fixture(t, {
    'playwright.config.ts':
      "export default defineConfig({use:{baseURL:'http://localhost:3100'},webServer:{url:'http://localhost:3200/api/health'}})",
    'apps/client/playwright.config.ts': "export default {use:{baseURL:'http://localhost:3300'}}",
    'apps/other/playwright.config.ts': "export default {webServer:{url:'http://127.0.0.1:3400/readyz'}}",
    'apps/unsafe/playwright.config.ts':
      "export default {webServer:{url:'http://127.0.0.1:3500/ready?secret=1'}}",
  });
  const h = await discoverProject(root);
  assert.deepEqual(values(h.bases), [
    'http://localhost:3100',
    'http://localhost:3300',
    'http://localhost:3200',
    'http://127.0.0.1:3400',
  ]);
  assert.deepEqual(h.pages, []);
  assert.deepEqual(h.reads, []);
});

test('extracts static reads from frontend JS, TypeScript, Angular, Vue, and Svelte scripts', async (t) => {
  const root = await fixture(t, {
    'src/client.ts': [
      "import http from 'axios';",
      "const endpoint = '/api/people' as const;",
      "http.get<Contact[]>('/api/v1/contacts', {timeout:5000});",
      "fetch(endpoint, {method:'get', headers:{Accept:'application/json'}});",
      "http({url:'/rest/v1/entries',method:'GET'});",
      "http.request({url:'/api/teams'});",
      "window.fetch('/records/');",
    ].join('\n'),
    'src/angular.service.ts':
      "import {HttpClient} from '@angular/common/http'; class Store { all() {return this.http.get<Note[]>('/api/notes')} }",
    'src/pages/clients/ajouter.vue': [
      '<template><form><label>Nom</label></form></template>',
      '<script lang="ts" setup>',
      'const customers = await fetch("/api/clients");',
      '</script>',
    ].join('\n'),
    'src/routes/boards/new/+page.svelte': '<script>fetch("/api/boards")</script><form></form>',
    'public/list.html': '<script>globalThis.fetch("/lists/items")</script><a href="/entries/new">New</a>',
    'app/(store)/tasks/new/page.tsx':
      'export default function Page(){return <form><input name="title" /></form>}',
    'app/[team]/add/page.tsx': 'export default () => <form/>',
  });
  const h = await discoverProject(root);
  assert.equal(h.truncated, false);
  assert.deepEqual(
    values(h.reads).sort(),
    [
      '/api/v1/contacts',
      '/api/people',
      '/rest/v1/entries',
      '/api/teams',
      '/records/',
      '/api/notes',
      '/api/clients',
      '/api/boards',
      '/lists/items',
    ].sort(),
  );
  assert.deepEqual(
    values(h.pages).sort(),
    ['/tasks/new', '/boards/new', '/clients/ajouter', '/entries/new'].sort(),
  );
  assert.equal(h.reads.find((s) => s.value === '/api/clients')?.line, 3);
});

test('proposes form pages from static links, routes and file conventions only when explicit', async (t) => {
  const root = await fixture(t, {
    'src/public.tsx': [
      'const entry = "/booking/new";',
      'const tree = <><Link href={entry}>Add</Link><Route path="/rows/add" />',
      '<a href="/logout">Leave</a><Link href="/records">All</Link></>;',
      "const routes = [{path:'/schedules/create',component:Form}];",
    ].join('\n'),
    'src/pages/tasks/index.tsx': 'export default () => <form action="/api/real-write"></form>',
    'public/form.html': '<form action="/users/delete"><input required/></form>',
    'public/index.html': '<form><input></form>',
    'app/homepage.tsx': 'export default () => <form/>',
    'app/reports/page.tsx': 'export default () => <form/>',
    'src/helper.js': 'const irrelevant = \'<a href="/tasks/add">\';',
    'src/demo.vue': '<!-- <a href="/old/new"/> --><Router-Link to="/people/form"/>',
  });
  const h = await discoverProject(root);
  assert.deepEqual(
    values(h.pages).sort(),
    ['/', '/tasks', '/booking/new', '/rows/add', '/schedules/create', '/form.html', '/people/form'].sort(),
  );
  assert.deepEqual(h.reads, []);
});

test('Playwright file-specific overrides, Angular and React root routes retain their source', async (t) => {
  const root = await fixture(t, {
    'playwright.config.ts': "export default {use:{baseURL:'http://localhost:6011'}}",
    'contacts.spec.ts': [
      "import {test} from '@playwright/test';",
      "test.use({baseURL:'http://127.0.0.1:6012'});",
      "test('create',async ({page})=>{ await page.goto('/contacts/new') });",
    ].join('\n'),
    'src/app/app.routes.ts': [
      "import type {Routes} from '@angular/router';",
      'export const routes: Routes = [',
      "  {path:'customers/create',component:NewCustomer},",
      "  {path:'groups',children:[{path:'add',component:NewGroup}]},",
      "  {path:'teams/:id/edit',component:TeamForm},",
      "  {path:'accounts/new',redirectTo:'login'}",
      '];',
    ].join('\n'),
    'src/member.tsx': "createBrowserRouter([{path:'members/new',element:<CreateMember/>}]);",
    'src/home.component.html': '<a routerLink="/groups/add">Add</a>',
    'src/nested.ts': "const children = [{path:'notes/create',component:NewNote}]",
  });
  const h = await discoverProject(root);
  assert.equal(h.truncated, false);
  assert.deepEqual(values(h.bases), ['http://localhost:6011', 'http://127.0.0.1:6012']);
  assert.equal(h.bases[1].kind, 'playwright.test.use');
  assert.deepEqual(values(h.pages), ['/contacts/new', '/groups/add', '/customers/create', '/members/new']);
  assert.equal(h.pages[2].line, 3);
});

test('requests with mutating, ambiguous or reassigned methods provide no read hints', async (t) => {
  const root = await fixture(t, {
    'src/unsafe.ts': [
      "import axios from 'axios';",
      "fetch('/api/firsts',{method:'POST',body:'1'});",
      "fetch('/api/seconds',{method:foo});",
      "fetch('/api/thirds', init);",
      "fetch('/api/fourths',{...init,method:'GET'});",
      "fetch('/api/fifths',{method:'get', ...opts});",
      "fetch('/api/sixths',{['method']:'DELETE'});",
      "fetch('/api/sevenths',{method:'GET',body:requestData});",
      "axios.delete('/api/eighths');",
      "axios.get('/api/ninths',{baseURL:'https://example.com'});",
      "axios({url:'/api/tenths',method:'patch'});",
      "const opts = {method:'get'}; opts.method = 'POST';fetch('/api/elevenths',opts);",
      "fetch('/api/casted-options',opts as RequestInit);",
      "fetch('/api/twelfths',{headers:{Authorization: getToken()}});",
      "axios.get('/api/entries',{params:{q:word}});",
      "const client = axios.create({baseURL:'https://example.com'});client.get('/api/others');",
      "const app = express();app.get('/api/routes',handle);",
      "const data = new Map();data.get('/api/maps');",
      "fetch('/api/allowed-items', {method:'GET'});",
    ].join('\n'),
    'src/shadow.ts': "function f(fetch:any){fetch('/api/users')} ",
    'src/hook.ts': "window.fetch = other;window.fetch('/api/users');fetch('/api/departments')",
    'src/mutable.ts': "let url='/api/users';fetch(url);",
    'src/duplicate.ts': "const urls='/api/root-users'; function test(urls:string) {fetch(urls);}",
    'src/comments.js': "/* fetch('/api/claims') */ const ignored = `fetch('/api/claims')`;",
  });
  const h = await discoverProject(root);
  assert.equal(h.truncated, false);
  assert.deepEqual(values(h.reads), ['/api/allowed-items']);
});

test('combines explicit same-origin Axios bases while declining remote, shadowed, mutable and intercepted clients', async (t) => {
  const root = await fixture(t, {
    'app/client.ts': [
      "import axios from 'axios';",
      "const client = axios.create({baseURL:'/api/v1/', timeout:3000});",
      "client.get('/contacts');",
      "client.get('entries.json');",
      "client.get('../unrelated-items');",
      "axios.get('records');",
      "client.get('//external.invalid/tasks');",
      "client.get('/other-contacts',{baseURL:'/other'});",
      "const api = axios.create({baseURL:'https://remote.invalid'});",
      "api.get('/customers');",
      "const userApi=axios.create({baseURL:'/api/'+tenant});",
      "userApi.get('/customers');",
      "const service=axios.create({baseURL:'/api'});",
      "service.defaults.baseURL=remote; service.get('/orders');",
    ].join('\n'),
    'app/mutable.ts': "axios.defaults.baseURL = 'https://other.invalid';axios.get('/api/tasks')",
    'app/intercept.ts': "axios.interceptors.request.use(transform); axios.get('/api/items')",
    'app/shadowed.ts': "import axios from 'axios'; function run(axios: Api){axios.get('/api/items')}",
    'app/require.cjs':
      "const http = require('axios'); const client = http.create({baseURL:'/rest'}); client.get('/files')",
  });
  const h = await discoverProject(root);
  assert.equal(h.truncated, false);
  assert.deepEqual(values(h.reads), ['/api/v1/contacts', '/api/v1/entries.json', '/rest/files']);
  assert.ok(h.reads.every((r) => r.kind === 'axios.instance.get'));
});

test('tests with project fixtures can qualify even without a direct import or navigation', async (t) => {
  const root = await fixture(t, {
    'journey.spec.ts': [
      "import {test} from './fixtures';",
      "test.use({baseURL:'http://localhost:6010'});",
      "test('flow', async({page,request}) => {",
      "  await page.getByLabel('Name').fill('name');",
      "  await request.get('/api/entries');",
      '});',
    ].join('\n'),
    'math.spec.ts': "test('ok',()=>assert.equal(1+1,2))",
    'node.ts': "const url = '/api/clients'; console.log(url)",
  });
  const h = await discoverProject(root);
  assert.deepEqual(h.specs, ['journey.spec.ts']);
  assert.deepEqual(values(h.bases), ['http://localhost:6010']);
  assert.deepEqual(values(h.reads), ['/api/entries']);
});

test('browser unit tests and fully intercepted synthetic pages do not imply a running application', async (t) => {
  const root = await fixture(t, {
    'tests/unit/form.test.ts': [
      "import {test} from 'node:test';",
      "import {chromium} from 'playwright';",
      "test('isolated',async()=>{const page=await browser.newPage();await page.goto('http://127.0.0.1:41011');});",
    ].join('\n'),
    'tests/unit/query.test.cjs': "const {it} = require('vitest');it('mock',()=>fetch('/api/imaginary-items'));",
    'tests/unit/check.spec.ts':
      "import {test} from '@jest/globals';test('example',()=>page.goto('/dummy/new'));",
    'e2e/partial.spec.ts': [
      "import {test} from '@playwright/test';",
      "test('simulated API',async({page})=>{",
      "  await page.route('**/api/orders',route=>route.fulfill({json:[]}));",
      "  await page.evaluate(()=>fetch('/api/orders'));",
      '});',
    ].join('\n'),
    'e2e/mocked.spec.ts': [
      "import {test} from '@playwright/test';",
      "test('synthetic',async({page,context})=>{",
      "  await context.route('**/*',route=>route.fulfill({body:'<form></form>'}));",
      "  await page.goto('http://127.0.0.1:41012/tasks/new');",
      '});',
    ].join('\n'),
  });
  const h = await discoverProject(root);
  assert.deepEqual(h.specs, ['e2e/mocked.spec.ts', 'e2e/partial.spec.ts']);
  assert.deepEqual(h.bases, []);
  assert.deepEqual(h.pages, []);
  assert.deepEqual(h.reads, []);
});

test('no external URLs, actions, single records, sensitive pages, query strings, fragments or dynamic URLs', async (t) => {
  const urls = [
    '/api/contacts/123',
    '/api/users/James',
    '/accounts/current',
    '/me',
    '/settings',
    '/api/contacts?user=abc',
    '/api/token',
    '/api/keys',
    '/api/credentials',
    '/api/secret-keys',
    '/api/session',
    '/api/analytics',
    '/api/mark-all',
    '/admin/users',
    '/api/deleteUsers',
    '/api/clear-caches',
    '/api/v1/reset-passwords',
    '/api/send-messages',
    '/api/invoices',
    '/api/users#test',
    '/api/people/me',
    '/api/track-events',
    'https://example.org/api/users',
    '//api.example.org/users',
    '/api/../clients',
    '/api/%2e%2e/clients',
    '/api/orders/ada-lovelace',
    'api/orders',
    'http://localhost:8080/api/users',
    '/api/users/7c2e5656-f79a',
    '/api/orders/lookup',
    '/api/export',
    '/api/all-assets',
    '/api/feedbacks/' + 'a'.repeat(63),
    '/api/contacts?limit=50',
    '/api/auth/callback',
    '/api/webhooks',
    '/api/logs',
    '/api/set-values',
    '/api/notify-subscribers',
    '/api/refund-orders',
    '/api/transfers',
    '/api/sign-in-users',
    '/api/beacons',
    '/api/event-records',
    '/api/analytics.json',
    '/api/users/.json',
  ];
  const badBases = [
    'http://example.invalid',
    'http://localhost.evil.com/',
    'http://example@localhost',
    'http://127.1',
    'http://0.0.0.0:3001',
    'http://0x7f000001/',
    'http://127.0.0.1:99999',
    'file:///C:/foo',
    'http://192.168.1.1/',
    'http://localhost:6001/?key=do-not-return',
    'https://localhost:443/logout',
    'http://[::1]:8080?secret=abc',
    'http://localhost/../delete',
    'http://localhost/%2E%2E/',
  ];
  const root = await fixture(t, {
    'src/http.js':
      urls.map((url) => 'fetch(' + JSON.stringify(url) + ');').join('\n') +
      '\nfetch("/api/" + resource);fetch(\x60/api/\x24{resource}\x60);fetch(\x60/api/all-tasks\x60);',
    'e2e/pages.spec.ts': [
      "import {test} from '@playwright/test';",
      ...[
        ...badBases,
        '/login',
        '/users/create?token=abc',
        '/profile/123',
        '/admin/roles',
        '/reset',
        '/delete-all',
        '/auth',
      ].map((url) => 'page.goto(' + JSON.stringify(url) + ');'),
    ].join('\n'),
    'playwright.config.ts':
      'export default {projects:' + JSON.stringify(badBases.map((baseURL) => ({ use: { baseURL } }))) + '}',
    'vite.config.ts': "export default {server:{port:4321,host:'0.0.0.0'}}",
    'package.json': JSON.stringify({
      scripts: {
        dev: 'vite --host example.org --port 80',
        start: 'next dev -p 3001 && echo NO',
        serve: 'unknown --port 3000',
      },
    }),
  });
  const h = await discoverProject(root);
  assert.deepEqual(values(h.reads), ['/api/all-tasks']);
  assert.deepEqual(values(h.pages), []);
  assert.deepEqual(values(h.bases), []);
  assert.ok(!JSON.stringify(h).includes('do-not-return'));
});
