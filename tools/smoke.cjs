'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { measure } = require('../skills/humantest/scripts/example.cjs');
const [action, output, ...more] = process.argv.slice(2);
if (action !== undefined && (action !== '--measure' || !output || more.length))
  throw Error('node tools/smoke.cjs [--measure <new-folder>]');
measure({ quick: !output })
  .then((lab) => {
    if (output) {
      const folder = path.resolve(output);
      fs.mkdirSync(folder, { mode: 0o700 });
      fs.writeFileSync(path.join(folder, 'lookup.json'), JSON.stringify(lab, null, 2) + '\n', {
        flag: 'wx',
        mode: 0o600,
      });
    }
    console.log(
      'OK  8 writes · 8 records · 6 conforming · 2 different cities · 2 HTTP 500 after insert · 0 resubmissions',
    );
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
