// Which addresses count as "on this network".
//
// A direct connection is only ever offered these addresses, on both devices, and
// no STUN or TURN server is configured. So if a direct connection opens at all,
// one device reached the other at a private address or at a .local name, and
// .local names only resolve on the same network.

export function isLocalAddress(addr) {
  if (!addr) return false;
  const a = addr.toLowerCase().replace(/^\[|\]$/g, '');
  if (a.endsWith('.local')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) {
    const [x, y] = a.split('.').map(Number);
    return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  return /^fe[89ab][0-9a-f]:/.test(a) || /^f[cd][0-9a-f]{2}:/.test(a);
}

/** True for a host candidate at a local address. Everything else is dropped. */
export function isLocalCandidate(line) {
  const p = String(line).replace(/^a=/, '').trim().split(/\s+/);
  return /^candidate:/.test(p[0] || '') && p[6] === 'typ' && p[7] === 'host' && isLocalAddress(p[4]);
}

export const stripCandidates = (sdp) =>
  sdp.split(/\r?\n/).filter((l) => !/^a=(candidate|end-of-candidates)/.test(l)).join('\r\n');

/** Reads the route a live connection is really using from the browser's own statistics. */
export async function describeRoute(pc) {
  const stats = await pc.getStats();
  let pair;
  for (const s of stats.values()) {
    if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
  }
  if (!pair) {
    for (const s of stats.values()) {
      if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) pair = s;
    }
  }
  if (!pair) return null;
  const end = (id) => {
    const c = stats.get(id) || {};
    return { type: c.candidateType || 'unknown', address: c.address || c.ip || '', protocol: c.protocol || '' };
  };
  const mine = end(pair.localCandidateId);
  const theirs = end(pair.remoteCandidateId);
  return {
    mine,
    theirs,
    rttMs: pair.currentRoundTripTime == null ? null : Math.round(pair.currentRoundTripTime * 1000),
    // Belt and braces: these types mean the traffic left through a router or a relay.
    local: ![mine.type, theirs.type].some((t) => t === 'srflx' || t === 'relay'),
  };
}
