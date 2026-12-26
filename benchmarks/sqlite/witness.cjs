'use strict';

// Benchmark instrumentation only. On every request by the real reader for
// its own verified file, take an independent snapshot of this synthetic
// application's fixed schema. Do not return a single field, column or row to
// the reader. No shared connection, generated query, marker or verdict.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

module.exports = function witness(directory, selected) {
  const events = path.join(directory, 'active.jsonl');
  const log = path.join(directory, 'sqlite-reads.jsonl');
  const file = path.join(directory, 'records.test.sqlite');
  let counter=0;
  function latest() {
    const last = fs.readFileSync(events,'utf8').trim().split('\n').at(-1);
    return JSON.parse(last).seq;
  }
  return Object.freeze({
    current() {
      const value = selected.current();
      if (!value) return value;
      if (path.relative(value,file)) throw new Error('Base inattendue');
      const previous = latest();
      const db=new DatabaseSync(file,{readOnly:true});
      let rows;
      try {rows=db.prepare('SELECT * FROM main.records ORDER BY id ASC').all();}
      finally {db.close();}
      const last=latest();
      // A concurrent event would prevent an exact causal comparison.
      if (previous===last) fs.appendFileSync(log,JSON.stringify({read:++counter,afterSeq:last,rows})+'\n');
      return value;
    },
  });
};
