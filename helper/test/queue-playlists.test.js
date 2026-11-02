'use strict';
// The queue keeps the playlists a job needs, also when the browser sent many megabytes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.REELHEIST_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-queue-pl-'));

const { Queue } = require('../lib/jobs');

const SRC = 'http://127.0.0.1:9/hls/master.m3u8';
const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Türkçe",LANGUAGE="tr",DEFAULT=YES,URI="audio/tr.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,AUDIO="aud"
480/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="aud"
1080/index.m3u8
`;
const big = '#EXTM3U\n' + 'x'.repeat(1500 * 1024);

test('resolved keeps the chosen variant and audio of a playlist set over 2 MB', async () => {
  const q = new Queue({ notify: () => {} });
  q.jobs = [];
  q.kick = () => {}; // no download: this test looks at the stored job only
  await q.save();
  const { job } = await q.add({
    state: 'resolving',
    pageUrl: 'https://s.test/e1',
    meta: { kind: 'episode', name: 'Show', season: 1, episode: 1 },
    group: { key: 'Show/S1', name: 'Show', season: 1, count: 1 },
  });
  await q.resolved(job.id, {
    source: { kind: 'hls', url: SRC, headers: {} },
    // Map order puts the 480p variant first: the old 2 MB cut dropped the 1080p one.
    playlists: {
      [SRC]: MASTER,
      'http://127.0.0.1:9/hls/480/index.m3u8': big,
      'http://127.0.0.1:9/hls/1080/index.m3u8': big,
      'http://127.0.0.1:9/hls/audio/tr.m3u8': big,
    },
    subtitles: [],
  });
  const kept = Object.keys(q.jobs.find(j => j.id === job.id).playlists).sort();
  assert.deepStrictEqual(kept, [SRC, 'http://127.0.0.1:9/hls/1080/index.m3u8', 'http://127.0.0.1:9/hls/audio/tr.m3u8'].sort());
});
