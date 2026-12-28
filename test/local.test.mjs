import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalAddress, isLocalCandidate, stripCandidates } from '../src/local.js';

test('only private and .local addresses count as local', () => {
  for (const a of ['192.168.1.4', '10.0.0.9', '172.16.0.1', '172.31.9.9', '169.254.1.1', 'fe80::1', 'fd12:3456::1', '1f4712db-ea17.local']) {
    assert.ok(isLocalAddress(a), a);
  }
  for (const a of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '192.169.1.1', '2600:1700::1', '', undefined, 'example.com', 'local']) {
    assert.ok(!isLocalAddress(a), String(a));
  }
});

test('only host candidates at local addresses are passed on', () => {
  const cand = (addr, typ) => `candidate:1 1 udp 2113937151 ${addr} 5000 typ ${typ} generation 0`;
  assert.ok(isLocalCandidate(cand('192.168.1.4', 'host')));
  assert.ok(isLocalCandidate('a=' + cand('abc.local', 'host')));
  assert.ok(!isLocalCandidate(cand('192.168.1.4', 'srflx')));
  assert.ok(!isLocalCandidate(cand('192.168.1.4', 'relay')));
  assert.ok(!isLocalCandidate(cand('2600:1700::1', 'host')));
  assert.ok(!isLocalCandidate(''));
});

test('candidates are stripped from session descriptions', () => {
  const sdp = 'v=0\r\na=candidate:1 1 udp 1 8.8.8.8 1 typ host\r\na=mid:0\r\na=end-of-candidates\r\n';
  assert.equal(stripCandidates(sdp), 'v=0\r\na=mid:0\r\n');
});
