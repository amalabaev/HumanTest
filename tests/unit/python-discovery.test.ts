import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { discoverProject } from '../../src/discovery';
import { inspectPython } from '../../src/discovery/python';

const fastapi = 'from fastapi import FastAPI, HTTPException\napp = FastAPI()\n';
const flask = 'from flask import Flask, request, jsonify\napp = Flask(__name__)\n';
const list = '@app.get("/api/books")\nasync def list_books() -> list[Book]:\n    return []\n';

function inspect(source: string) {
  const result: string[] = [];
  inspectPython(source, {
    add(channel, path, _line, score) {
      assert.equal(channel, 'reads');
      assert.ok(score >= 88);
      result.push(path);
    },
    spec: () => assert.fail('Python is not a Playwright spec'),
    incomplete: () =>
      assert.fail('unsupported syntax should skip a hint, not block existing project selection'),
  });
  return result;
}

test('only conventional Python entry points are inspected, without execution, host or form discovery', async (t) => {
  const project = await mkdtemp(join(await realpath(tmpdir()), 'ht-python-'));
  t.after(() => rm(project, { recursive: true, force: true, maxRetries: 3 }));
  const add = async (name: string, source: string) => {
    const path = join(project, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  };
  await add(
    'backend/app/main.py',
    fastapi +
      [
        'open(' + JSON.stringify(join(project, 'never-created.txt')) + ', "w").close()',
        'raise RuntimeError("module must never be executed")',
        '@app.get("/api/books/all", response_model=list[Book])',
        'async def list_books() -> list[Book]:',
        '    return []',
        '@app.post("/api/books/create")',
        'def create_book(book: Book): return book',
        '@app.get("/books/new")',
        'def index(): return "Form"',
      ].join('\n'),
  );
  await add(
    'server.py',
    flask +
      [
        "@app.route('/api/people/', methods = [ 'GET' ])",
        'def people():',
        '    return jsonify([])',
        '@app.get("/api/v1/products")  # @app.get("/api/phantoms")',
        'def get_all_products(): return []',
        'if __name__ == "__main__":',
        '    app.run(host="localhost",port=3400)',
      ].join('\r\n'),
  );
  for (const file of [
    'other.py',
    'settings.py',
    'setup.py',
    'app.prod.py',
    'api_urls.py',
    'migrations/app.py',
    'docs/app.py',
    'tests/main.py',
    'examples/api.py',
    'venv/app.py',
    'site-packages/main.py',
    'app/settings.py',
    'server/secrets/main.py',
    'src/.venv/app.py',
    'api/test/server.py',
    'backend/server.dist.py',
  ]) {
    await add(file, flask + '@app.get("/api/ignored-books")\ndef list(): return []');
  }
  const result = await discoverProject(project);
  assert.equal(result.scanned, 2);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.bases, []);
  assert.deepEqual(result.pages, []);
  assert.deepEqual(result.specs, []);
  assert.deepEqual(
    result.reads.map((x) => [x.file, x.line, x.kind, x.value]),
    [
      ['backend/app/main.py', 5, 'fastapi.get', '/api/books/all'],
      ['server.py', 3, 'flask.route', '/api/people/'],
      ['server.py', 6, 'flask.get', '/api/v1/products'],
    ],
  );
  assert.ok(!JSON.stringify(result).includes('never-created'));
  await assert.rejects(access(join(project, 'never-created.txt')));
});

test('Python comments, docstrings, multiline expressions, interpolated strings and stacked decorators are inert', () => {
  const samples = [
    '# """ quote inside a comment',
    'text = r"""A quoted example.',
    '@app.get("/api/hidden-books")',
    'def list(): return []',
    '"""',
    "'''",
    '@app.get("/api/demos")',
    'def list(): return []',
    "'''",
    'text = "A # followed by \\"quotes\\" and @app.get(\'/api/examples\')"',
    '@requires_permission(',
    '   "auth",',
    ')',
    '@app.get("/api/cars")',
    'def list(): return []',
    '@app.get("/api/songs")',
    '@login_required',
    'def get_songs(): return []',
    '@app.get(f"/api/{group}")',
    'def list(): return []',
    "@app.get(  '/api/artists'  ) # actual route",
    'def read_artists(): return []',
  ];
  assert.deepEqual(inspect(fastapi + samples.join('\n')), ['/api/artists']);
  assert.deepEqual(inspect(fastapi + 'rows = (\n some_data\n @app.get("/api/matrices")\n)\n'), []);
  assert.deepEqual(inspect("'''\n" + fastapi + list + "'''"), []);
  assert.deepEqual(inspect(fastapi + "'''\n" + list), []);
  assert.deepEqual(inspect(fastapi + 'f"""\n' + list + '"""'), []);
  assert.deepEqual(inspect(fastapi + 'a = other \\\n' + list), []);
  assert.deepEqual(inspect('# coding: latin-1\n' + fastapi + list), []);
  assert.deepEqual(inspect(fastapi + 'x = "unfinished\n' + list), []);
  assert.deepEqual(inspect(fastapi + 'x = (\n' + list), []);
  assert.deepEqual(inspect(fastapi + 'x = [)\n' + list), []);
});

test('only literal explicit GETs with simple read handlers qualify', () => {
  const invalid = [
    '@app.route("/api/books")',
    '@app.route("/api/books", methods=["POST"])',
    '@app.route("/api/books", methods=["GET","POST"])',
    '@app.route("/api/books", methods=["GET"], subdomain="admin")',
    '@app.route("/api/books", methods=methods)',
    '@app.get("/api/books", methods=["GET"])',
    '@app.get("/api/books", dependencies=[Depends(require_login)])',
    '@app.get(f"/api/books")',
    '@app.get(base + "/api/books")',
    '@app.get("/api/" "books")',
    '@app.get("/api/\\x62ooks")',
    '@app.get("""/api/books""")',
    '@app.get(r"/api/books")',
    '@app.get(path)',
    '@app.post("/api/books")',
    '@app.delete("/api/books")',
    '@other.get("/api/books")',
    '@router.get("/api/books")',
    '@api.get("/api/books")',
    '@app.get("/api/books") if allowed else decorator',
    '@app.get("/api/books") or decorator',
    '@app.get("/api/books")()',
  ];
  for (const route of invalid)
    assert.deepEqual(inspect(flask + route + '\ndef list_books(): return []'), [], route);
  assert.deepEqual(
    inspect(fastapi + '@app.route("/api/books", methods=["GET"])\ndef list_books(): return []'),
    [],
  );
  for (const path of [
    'http://localhost:3000/api/books',
    '//localhost/api/books',
    '/api/admin/books',
    '/api/books/<id>',
    '/api/{name}/books',
    '/api/books?token=private',
    '/api/books#fragment',
    '/api/books/new',
    '/api/books/export',
    '/api/credentials',
    '/api/orders/42',
    '/api/payments',
    '/api/./books',
    '/api/books?take=1',
  ]) {
    assert.deepEqual(inspect(fastapi + '@app.get("' + path + '")\ndef list(): return []'), [], path);
  }
  for (const definition of [
    'def clear_books():',
    'def delete_all():',
    'def get_and_reset_books():',
    'class List:',
    'def list_books(page:int):',
    'def list_books(db=Depends(auth)):',
    'def get_books(user=None):',
    'async def send():',
  ]) {
    assert.deepEqual(
      inspect(fastapi + '@app.get("/api/books")\n' + definition + '\n    return []'),
      [],
      definition,
    );
  }
});

test('literal metadata and disabled built-in routes leave a direct Python reader discoverable', () => {
  const route = list.replace('"/api/books")', '"/api/books", response_model=List[schemas.Book])');
  const withOptions = fastapi.replace(
    'FastAPI()',
    [
      'FastAPI(',
      '    title="A, B & C",  # ignored',
      '    summary="Collections", description="Annuaire des livres",',
      '    version="1.0", docs_url=None,',
      '    redoc_url=None, openapi_url=None,',
      ')',
    ].join('\n'),
  );
  assert.deepEqual(inspect(withOptions + route), ['/api/books']);
  assert.deepEqual(inspect(flask.replace('__name__', '__name__, static_folder=None,') + list), ['/api/books']);
  assert.deepEqual(inspect(withOptions + route.replace('schemas.Book', 'factory()')), []);
  assert.deepEqual(inspect(withOptions + route.replace('schemas.Book', 'A, B')), []);
});

test('a mount, duplicate, expression or unknown option blocks route inference', () => {
  for (const options of [
    'title="Valid", root_path="/prefix"',
    'title="A", title="B"',
    'version=VERSION',
    'title=f"{name}"',
    'title=r"books"',
    'dependencies=[Depends(auth)]',
    'openapi_url="/api/books"',
    'docs_url=DISABLED',
    'title=resolve()',
    'middleware=layers',
    '**settings',
    'title="Books",,',
    ',',
  ])
    assert.deepEqual(inspect(fastapi.replace('FastAPI()', 'FastAPI(' + options + ')') + list), [], options);
  for (const options of [
    '',
    '__name__, static_folder="assets"',
    '__name__, static_folder=folder',
    'static_folder=None',
    '__name__, subdomain_matching=True',
  ]) {
    assert.deepEqual(inspect(flask.replace('__name__', options) + list), [], options);
  }
});

test('a real import and a single direct unshadowed app are required', () => {
  for (const prefix of [
    '',
    'app=FastAPI()\n',
    'from other import FastAPI\napp=FastAPI()\n',
    'from fastapi import FastAPI as Fake\napp=FastAPI()\n',
    'from fastapi import FastAPI\napp=FastAPI(root_path="/service")\n',
    'from fastapi import FastAPI\napp=APIRouter(prefix="/v1")\n',
    'from flask import Flask\napp=Blueprint("service", __name__)\n',
    fastapi + 'router.include_router(app, prefix="/examples")\n',
    fastapi + 'app.add_middleware(proxy)\n',
    fastapi + 'app.mount("/v1", other)\n',
    fastapi + 'app.include_router(api)\n',
    fastapi + '@app.post("/api/books/create", response_model=(app:=other))\ndef create(): pass\n',
    fastapi + 'app.get = fake\n',
    fastapi + 'FastAPI = Fake\n',
    fastapi + 'def app(): pass\n',
    fastapi + 'app=other\n',
    fastapi + 'api=FastAPI()\n',
    fastapi + 'from another import *\n',
    fastapi + 'from another import service as app\n',
    fastapi + 'app, other = items\n',
    flask + 'app.register_blueprint(other, url_prefix="/v1")\n',
  ])
    assert.deepEqual(inspect(prefix + list), [], prefix);
  assert.deepEqual(
    inspect(fastapi + 'if enabled:\n   @app.get("/api/books")\n   def list_books(): return []'),
    [],
  );
  assert.deepEqual(inspect(fastapi + list + 'app = Fake()\n'), []);
  assert.deepEqual(inspect((fastapi + list).replaceAll('app', 'api')), ['/api/books']);
});
