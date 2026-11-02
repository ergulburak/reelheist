'use strict';
// The playlists a job keeps: the ones its download reads, nothing else.
//
// The browser sends every playlist it read for the source (master, up to 16 variants, audio
// and subtitle renditions). Some hosts answer playlist requests only inside the page, so a
// playlist the job needs must not be dropped; the others only make jobs.json bigger.

const hls = require('./hls');
const { pickVariant } = require('./probe');

const isPlaylist = v => typeof v === 'string' && v.startsWith('#EXTM3U');

// job: { source: { url }, quality: { height } | null, audio: 'all' | [names] }
function jobPlaylists(playlists, job) {
  if (!playlists || typeof playlists !== 'object') return null;
  const valid = Object.fromEntries(Object.entries(playlists).filter(([, v]) => isPlaylist(v)));
  if (!Object.keys(valid).length) return null;
  const src = job?.source?.url;
  const top = valid[src];
  // The helper reads the master itself: it cannot tell which ones it will need.
  if (!top) return valid;
  const keep = new Set([src]);
  if (hls.isMaster(top)) {
    // The same choice as planHls in download.js.
    const master = hls.parseMaster(top, src);
    const variant = pickVariant(master.variants, job.quality?.height || null);
    if (variant) {
      keep.add(variant.url);
      const group = variant.audioGroup;
      const audios = master.audios.filter(a => a.url && (!group || a.groupId === group));
      const chosen = job.audio && job.audio !== 'all' ? audios.filter(a => job.audio.includes(a.name)) : audios;
      for (const a of chosen) keep.add(a.url);
    }
    for (const s of master.subtitles) if (s.url) keep.add(s.url);
  }
  return Object.fromEntries(Object.entries(valid).filter(([k]) => keep.has(k)));
}

module.exports = { jobPlaylists };
