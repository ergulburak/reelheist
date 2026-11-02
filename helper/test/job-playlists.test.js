'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { jobPlaylists } = require('../lib/job-playlists');

const SRC = 'https://x.test/hls/master.m3u8';
const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Türkçe",LANGUAGE="tr",DEFAULT=YES,URI="audio/tr.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=NO,URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Türkçe",LANGUAGE="tr",URI="subs/tr.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,AUDIO="aud",SUBTITLES="subs"
480/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="aud",SUBTITLES="subs"
1080/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,AUDIO="aud",SUBTITLES="subs"
720/index.m3u8
`;
const MEDIA = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg0.ts\n#EXT-X-ENDLIST\n';
const u = p => `https://x.test/hls/${p}`;

function all() {
  return {
    [SRC]: MASTER,
    [u('480/index.m3u8')]: MEDIA,
    [u('1080/index.m3u8')]: MEDIA,
    [u('720/index.m3u8')]: MEDIA,
    [u('audio/tr.m3u8')]: MEDIA,
    [u('audio/en.m3u8')]: MEDIA,
    [u('subs/tr.m3u8')]: MEDIA,
    'https://ads.test/ad.m3u8': MEDIA,
  };
}
const keys = p => Object.keys(p || {}).sort();

test('keeps the master, the chosen quality, the chosen audio and the subtitles only', () => {
  const out = jobPlaylists(all(), { source: { url: SRC }, quality: { height: 720 }, audio: ['Türkçe'] });
  assert.deepStrictEqual(keys(out), [SRC, u('720/index.m3u8'), u('audio/tr.m3u8'), u('subs/tr.m3u8')].sort());
});

test('no quality and all audio: the best variant and every audio of its group', () => {
  const out = jobPlaylists(all(), { source: { url: SRC }, quality: null, audio: 'all' });
  assert.deepStrictEqual(keys(out), [SRC, u('1080/index.m3u8'), u('audio/en.m3u8'), u('audio/tr.m3u8'), u('subs/tr.m3u8')].sort());
});

test('a big playlist set is not cut in the middle: what the job needs is all there', () => {
  // The old rule kept the first ~2 MB and dropped the rest, also the chosen variant.
  const p = all();
  const long = MEDIA + 'x'.repeat(900 * 1024);
  for (const k of Object.keys(p)) if (k !== SRC) p[k] = long;
  const out = jobPlaylists(p, { source: { url: SRC }, quality: { height: 1080 }, audio: 'all' });
  assert.ok(out[u('1080/index.m3u8')], 'chosen variant kept');
  assert.ok(out[u('audio/en.m3u8')] && out[u('audio/tr.m3u8')], 'audio kept');
});

test('a media playlist source keeps only itself', () => {
  const out = jobPlaylists({ [SRC]: MEDIA, 'https://ads.test/ad.m3u8': MEDIA }, { source: { url: SRC } });
  assert.deepStrictEqual(keys(out), [SRC]);
});

test('without the source playlist every playlist is kept (the helper reads the master itself)', () => {
  const p = all();
  delete p[SRC];
  assert.deepStrictEqual(keys(jobPlaylists(p, { source: { url: SRC } })), keys(p));
});

test('non-playlist values are dropped; nothing usable gives null', () => {
  assert.strictEqual(jobPlaylists({ [SRC]: '<html>', x: 5 }, { source: { url: SRC } }), null);
  assert.strictEqual(jobPlaylists(null, { source: { url: SRC } }), null);
});
