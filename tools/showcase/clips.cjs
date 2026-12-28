'use strict';

// node tools/showcase/clips.cjs <rendered Videos folder> <gallery directory>
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
async function build() {
  const [media, gallery, ...other] = process.argv.slice(2);
  assert(media && gallery && !other.length, 'Supply the video folder and gallery path.');
  const directory = path.resolve(gallery, 'videos');
  assert(fs.readFileSync(path.join(gallery, 'index.html'), 'utf8').includes('videos/'));
  const html = fs.readFileSync(path.join(__dirname, 'videos.html'), 'utf8');
  const files = [];
  for (const tag of ['01-reduced', '02-http500', '03-enter']) {
    for (const locale of ['fr', 'en']) {
      for (const ext of ['mp4', 'jpg']) {
        const name = 'HumanTest-' + tag + '-' + locale + '.' + ext;
        const from = path.join(media, name);
        assert(fs.lstatSync(from).isFile());
        const data = fs.readFileSync(from);
        assert(data.length < 9000000);
        if (ext === 'mp4') {
          assert.equal(data.subarray(4, 8).toString(), 'ftyp');
          assert(data.indexOf('moov') > 0 && data.indexOf('moov') < data.indexOf('mdat'));
        } else assert.equal(data.readUInt16BE(), 0xffd8);
        files.push([name, data]);
      }
    }
  }
  fs.mkdirSync(directory);
  for (const [name, data] of files) fs.writeFileSync(path.join(directory, name), data, { flag: 'wx' });
  fs.writeFileSync(path.join(directory, 'index.html'), html, { flag: 'wx' });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    const cover = files.find(([n]) => n === 'HumanTest-01-reduced-en.jpg')[1].toString('base64');
    const logo = fs.readFileSync(path.join(gallery, 'icon.svg')).toString('base64');
    await page.setContent(`<style>
   *{box-sizing:border-box}body{margin:0;height:100vh;background:#f6f7f2;color:#103933;font:600 39px Arial,sans-serif;display:flex;justify-content:space-between;align-items:center;padding:0 92px}
   article{width:657px}header{display:flex;align-items:center;gap:14px;letter-spacing:-1.5px}h1{font-size:85px;letter-spacing:-5px;line-height:1.06;margin:60px 0 32px}em{font:italic 88px Georgia,serif;letter-spacing:-4px;color:#127359}p{font-size:30px;font-weight:400;margin:0;line-height:1.36}aside img{width:302px;border-radius:28px;box-shadow:0 14px 25px #0828202a}
   </style><article><header><img width="52" src="data:image/svg+xml;base64,${logo}">HumanTest</header><h1>Six checks pass.<br><em>Two are missing.</em></h1><p>Can you ship the fix?<br>Compare the reports in your browser.</p></article><aside><img src="data:image/jpeg;base64,${cover}"></aside>`);
    await page.screenshot({ path: path.join(directory, 'share.jpg'), quality: 92 });
    console.log('HumanTest · six clips, six posters and share card');
  } finally {
    await browser.close();
  }
}
build().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
