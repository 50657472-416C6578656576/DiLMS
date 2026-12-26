import { expect, it } from 'vitest';
import { roomSignal } from './events';
import { parseFrame } from './call';
import { combineMessages, mergeBoard } from './updates';
it('rejects unknown WebSocket messages, SDP from a missing peer and malformed ICE', () => {
  expect(roomSignal('{"type":"changed"}')).toBe('changed');
  expect(roomSignal('{"type":"changed","id":1}')).toBeUndefined();
  expect(roomSignal('{"type":"offer"}')).toBeUndefined();
  expect(parseFrame('{"type":"ping"}')).toEqual({ type: 'ping' });
  expect(parseFrame('{"type":"offer","sdp":"v=0"}')).toBeUndefined();
  expect(parseFrame('{"type":"ice","peer":"bad","candidate":123}')).toBeUndefined();
});
it('keeps chat tombstones when a late history page arrives', () => {
  const item = { id: 1, mine: false, created_at: '2027-01-01', text: null, revision: 8 };
  expect(combineMessages([item], [{ ...item, text: 'old', revision: 7 }])).toEqual([item]);
});
it('applies undo and resets after clearing the board', () => {
  const first = { id: 1, kind: 'stroke', mine: true, payload: {} };
  const board = { changes: [first], generation: 0, revision: 1, reset: true };
  expect(
    mergeBoard(board, {
      ...board,
      reset: false,
      revision: 2,
      changes: [{ ...first, id: 2, kind: 'undo', payload: { target: 1 } }],
    }).changes,
  ).toEqual([]);
  expect(mergeBoard(board, { ...board, generation: 3, revision: 3, changes: [] }).changes).toEqual([]);
});
it('recognizes the signalling handshake and validates all media flags', () => {
  const peer = 'f'.repeat(32);
  for (const type of ['ready', 'peer']) {
    expect(parseFrame(JSON.stringify({ type, peer }))).toEqual({ type, peer });
    expect(parseFrame(JSON.stringify({ type, peer: null }))).toEqual({ type, peer: null });
  }
  const state = { type: 'media', peer, mic: true, camera: false, screen: false, sound: true };
  expect(parseFrame(JSON.stringify(state))).toEqual(state);
  expect(parseFrame(JSON.stringify({ ...state, sound: 1 }))).toBeUndefined();
});
