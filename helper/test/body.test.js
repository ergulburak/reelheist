'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Readable } = require('stream');
const { readBody, MAX_BODY } = require('../lib/body');

const req = text => Readable.from([Buffer.from(text)]);

test('readBody parses a JSON body', async () => {
  assert.deepStrictEqual(await readBody(req('{"a":1}')), { a: 1 });
});

test('readBody accepts a body larger than 2 MB (playlists of a long film)', async () => {
  // Several media playlists of a 2-hour film with long signed segment URLs pass 2 MB easily.
  const big = 'x'.repeat(5 * 1024 * 1024);
  const body = await readBody(req(JSON.stringify({ playlists: { m: big } })));
  assert.strictEqual(body.playlists.m.length, big.length);
});

test('readBody still refuses a body over the limit', async () => {
  await assert.rejects(readBody(req('x'.repeat(2048)), 1024), /body too large/);
  assert.ok(MAX_BODY >= 32 * 1024 * 1024);
});

test('readBody of an empty body is an empty object', async () => {
  assert.deepStrictEqual(await readBody(Readable.from([])), {});
});
