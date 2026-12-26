'use strict';
const { DatabaseSync } = require('node:sqlite');

module.exports = function openStore(app, filename, phase) {
  const db = new DatabaseSync(filename, { readOnly: phase === 'cold' });
  const keys = app.fields.map((f) => f.key);
  if (keys.some((key) => !/^[a-z]+$/.test(key))) throw new Error('Column name');
  const quoted = keys.map((key) => '"' + key + '"');
  const schema =
    '(id INTEGER PRIMARY KEY AUTOINCREMENT, ' +
    quoted.map((name) => name + " TEXT NOT NULL DEFAULT ''").join(', ') +
    ') STRICT';
  const insertSql =
    'INSERT INTO records (' + quoted.join(', ') + ') VALUES (' + keys.map(() => '?').join(', ') + ')';

  if (phase === 'active') {
    db.exec('PRAGMA synchronous=FULL');
    db.exec('CREATE TABLE records ' + schema);
    db.prepare(insertSql).run(...app.example);
  }

  // This branch emulates an accidentally shadowed persistent table.
  if (app.storage === 'temporary') {
    db.exec('CREATE TEMP TABLE records ' + schema);
    db.exec('INSERT INTO temp.records SELECT * FROM main.records');
  }

  const read = db.prepare('SELECT * FROM records ORDER BY id ASC');
  const persistent = db.prepare('SELECT * FROM main.records ORDER BY id ASC');
  const find = db.prepare('SELECT * FROM records WHERE id=?');
  const project = (record) =>
    app.projection && record ? { id: record.id, [keys[0]]: record[keys[0]] } : record;

  function save(fields) {
    if (phase !== 'active') throw new Error('Read-only service');
    const values = keys.map((key) => fields[key]);
    if (app.storage === 'noSecond') values[1] = '';
    if (app.storage === 'swap') values.reverse();
    db.exec('BEGIN IMMEDIATE');
    try {
      let id;
      if (app.storage === 'sameId') {
        id = 1;
        const setters = quoted.map((column) => column + '=?').join(', ');
        db.prepare('UPDATE records SET ' + setters + ' WHERE id=?').run(...values, id);
      } else {
        const insert = db.prepare(insertSql);
        id = insert.run(...values).lastInsertRowid;
        if (app.storage === 'twice') insert.run(...values);
      }
      const record = find.get(id);
      db.exec(app.storage === 'rollback' ? 'ROLLBACK' : 'COMMIT');
      return project(record);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    save,
    all: () => read.all().map(project).reverse(),
    one: (id) => project(find.get(id)),
    live: () => read.all(),
    durable: () => persistent.all(),
    close: () => db.close(),
  };
};
