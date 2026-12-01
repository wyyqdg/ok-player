const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

test('backend executes account and task handlers for every request without response caching', async (t) => {
  const filename = path.resolve(__dirname, '../backend-api/server.js');
  const localRequire = createRequire(filename);
  const loaded = { exports: {} };
  const isolatedRequire = (name) => {
    if (name === 'dotenv') return { config() {} };
    if (name === './util/logger.js') return { info() {}, error() {} };
    if (name === './util/config.json') return { APP_CONF: { encrypt: false } };
    if (name === './util/request') {
      return () => {
        throw new Error('External requests are disabled in this fixture');
      };
    }
    return localRequire(name);
  };
  const source = fs.readFileSync(filename, 'utf8');
  const load = vm.runInThisContext(
    `(function(require, module, exports, __dirname) {\n${source}\nmodule.exports.fixtureServer = constructServer;\n})`,
    { filename },
  );
  load(isolatedRequire, loaded, loaded.exports, path.dirname(filename));
  let calls = 0;
  const app = await loaded.exports.fixtureServer([
    {
      route: '/fixture/account',
      module: async (query) => ({
        status: 200,
        cookie: [`fixture=${++calls}; Path=/`],
        body: {
          code: 200,
          identity: (typeof query.cookie === 'string'
            ? localRequire('./util/index').cookieToJson(query.cookie)
            : query.cookie
          ).FIXTURE_ACCOUNT,
          calls,
        },
      }),
    },
  ]);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = `http://127.0.0.1:${server.address().port}/fixture/account`;
  for (const transport of ['body', 'query', 'header']) {
    for (const identity of ['account1', 'account2', 'account3', 'account1']) {
      const cookie = `FIXTURE_ACCOUNT=${identity}`;
      const url = new URL(address);
      const options = { headers: {}, signal: AbortSignal.timeout(5000) };
      if (transport === 'body') {
        options.method = 'POST';
        options.headers['content-type'] = 'application/json';
        options.body = JSON.stringify({ cookie });
      } else if (transport === 'query') url.searchParams.set('cookie', cookie);
      else options.headers.cookie = cookie;
      const before = calls;
      const response = await fetch(url, options);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json();
      assert.equal(body.identity, identity);
      assert.equal(body.calls, before + 1);
      assert.equal(response.headers.get('set-cookie'), `fixture=${body.calls}; Path=/`);
    }
  }
  assert.equal(calls, 12);
});
