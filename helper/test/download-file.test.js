'use strict';
// A direct MP4 goes to disk piece by piece, with progress, stats and resume.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { downloadFile } = require('../lib/download');

const DATA = crypto.randomBytes(3 * 1024 * 1024 + 123);

// opts.ranges: answer Range with 206 (default true). opts.cutOnce: close the first full answer
// after this many bytes. Every request's Range header goes to server.ranges.
function serve(opts = {}) {
  const { ranges = true, cutOnce = 0 } = opts;
  let cut = cutOnce;
  const server = http.createServer((req, res) => {
    server.ranges.push(req.headers.range || null);
    const m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    let start = 0;
    if (m && ranges) {
      start = Number(m[1]);
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Length': DATA.length - start,
        'Content-Range': `bytes ${start}-${DATA.length - 1}/${DATA.length}`,
        'Accept-Ranges': 'bytes',
      });
    } else {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': DATA.length, 'Accept-Ranges': ranges ? 'bytes' : 'none' });
    }
    const body = DATA.subarray(start);
    if (cut && !start) {
      const n = cut;
      cut = 0;
      res.write(body.subarray(0, n), () => res.destroy());
      return;
    }
    // Several writes, so the client sees the body in pieces.
    const step = 256 * 1024;
    let i = 0;
    const next = () => {
      if (i >= body.length) return res.end();
      const chunk = body.subarray(i, i + step);
      i += step;
      if (res.write(chunk)) setImmediate(next); else res.once('drain', next);
    };
    next();
  });
  server.ranges = [];
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

const workDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rh-file-'));
const job = server => ({ source: { kind: 'file', url: `http://127.0.0.1:${server.address().port}/v.mp4`, headers: {} } });

test('writes the file to disk and reports progress and stats', async () => {
  const server = await serve();
  try {
    const dir = workDir();
    const seen = [];
    const r = await downloadFile(job(server), dir, p => seen.push(p));
    assert.ok(fs.readFileSync(r.streams[0].file).equals(DATA));
    assert.strictEqual(r.direct, true);
    assert.ok(seen.length >= 2, 'progress while it runs, not only at the end');
    assert.ok(seen.every(p => p.totalBytes === DATA.length));
    assert.strictEqual(seen.at(-1).bytes, DATA.length);
    assert.strictEqual(r.stats.bytes, DATA.length);
    assert.ok(r.stats.downloadMs >= 0);
    assert.strictEqual(r.stats.retries, 0);
    assert.strictEqual(r.stats.peakConnections, 1);
  } finally { server.close(); }
});

test('continues a part file from an earlier run with a Range request', async () => {
  const server = await serve();
  try {
    const dir = workDir();
    fs.writeFileSync(path.join(dir, 'direct.mp4.part'), DATA.subarray(0, 1000000));
    const r = await downloadFile(job(server), dir, () => {});
    assert.deepStrictEqual(server.ranges, ['bytes=1000000-']);
    assert.ok(fs.readFileSync(r.streams[0].file).equals(DATA));
  } finally { server.close(); }
});

test('a dropped connection is resumed where it stopped', async () => {
  const server = await serve({ cutOnce: 700000 });
  try {
    const r = await downloadFile(job(server), workDir(), () => {}, null, { retryDelayMs: 10 });
    assert.strictEqual(server.ranges[0], null);
    assert.match(server.ranges[1] || '', /^bytes=\d+-$/);
    assert.ok(fs.readFileSync(r.streams[0].file).equals(DATA));
    assert.strictEqual(r.stats.retries, 1);
  } finally { server.close(); }
});

test('a server that ignores Range sends the whole file again: start over', async () => {
  const server = await serve({ ranges: false });
  try {
    const dir = workDir();
    fs.writeFileSync(path.join(dir, 'direct.mp4.part'), Buffer.alloc(500000, 1));
    const r = await downloadFile(job(server), dir, () => {});
    assert.ok(fs.readFileSync(r.streams[0].file).equals(DATA));
  } finally { server.close(); }
});

test('pause (abort) keeps the bytes on disk for the next run', async () => {
  const server = await serve();
  try {
    const dir = workDir();
    const ctrl = new AbortController();
    await assert.rejects(downloadFile(job(server), dir, p => {
      if (p.bytes > 500000) ctrl.abort(new Error('paused'));
    }, ctrl.signal, { reportMs: 0 }));
    const kept = fs.statSync(path.join(dir, 'direct.mp4.part')).size;
    assert.ok(kept > 0 && kept < DATA.length);
    const r = await downloadFile(job(server), dir, () => {});
    assert.ok(fs.readFileSync(r.streams[0].file).equals(DATA));
  } finally { server.close(); }
});

test('a file finished in an earlier run (paused while copying) is not fetched again', async () => {
  const server = await serve();
  try {
    const dir = workDir();
    fs.writeFileSync(path.join(dir, 'direct.mp4'), DATA);
    const r = await downloadFile(job(server), dir, () => {});
    assert.deepStrictEqual(server.ranges, []);
    assert.strictEqual(r.stats.bytes, DATA.length);
  } finally { server.close(); }
});
