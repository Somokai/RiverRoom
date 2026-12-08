import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { DEFAULT_SETTINGS, defaultHandRules, type Command, type HandHistory, type Room } from '../src/shared/model';
import { assertRoom, createRoom, roomView, transition } from '../src/server/engine';
import { makeDeck } from '../src/server/cards';
import * as cardEngine from '../src/server/cards';
import * as stats from '../src/server/stats';
import { normalizeHistory, normalizeRoom, ROOM_SCHEMA_VERSION } from '../src/server/state';
import { openDatabase, type Database } from '../src/server/database';
import { Store, verifyTransfers } from '../src/server/store';

const settings = { ...DEFAULT_SETTINGS, smallBlind: 10, bigBlind: 20, minBuyIn: 1, autoDeal: false };
const prefix = ['As', '7c', 'Kd', '2d'];
const deck = [...prefix, ...makeDeck().filter(card => !prefix.includes(card))];
let now = 1_900_000_000_000;
function send(room: Room, actor: string, command: Command) {
  const result = transition(room, actor, command, { now: ++now, deck });
  assertRoom(result.room);
  verifyTransfers(room, result.room, result.transfers);
  return result;
}
function table(bounty = 75) {
  let room = createRoom({ id: 'bounties', code: 'BOUNTY35', name: 'Automatic bounties',
    hostId: 'p0', hostName: 'Winner', buyIn: 1000, settings }, { now: ++now }).room;
  room = send(room, 'p1', { type: 'join', name: 'Payer' }).room;
  room = send(room, 'p1', { type: 'fund', amount: 1000 }).room;
  room = send(room, 'p0', { type: 'approve', requestId: room.requests.at(-1)!.id, approve: true }).room;
  room = send(room, 'p0', { type: 'next_hand', rules: { ...defaultHandRules(settings), sevenDeuceBounty: bounty } }).room;
  room = send(room, 'p0', { type: 'deal' }).room;
  return send(room, 'p0', { type: 'act', action: 'raise', amount: 60 }).room;
}

test('automatic awards reconcile stacks, pot-independent metadata, cash-outs, redaction and one-time settlement', () => {
  const before = table();
  const result = send(before, 'p1', { type: 'act', action: 'fold' });
  const room = result.room;
  expect(room.players.map(player => [player.stack, player.bountyNet, player.buyIns, player.cashOuts]))
    .toEqual([[1095, 0, 1000, 0], [905, 0, 1000, 0]]);
  expect(room.hand).toMatchObject({ awardedPot: 40, bounty: { payments: { p1: 75 }, totalPaid: 75 },
    balanceAfter: { p0: 1095, p1: 905 } });
  const payment = result.transfers.find(entry => entry.kind === 'bounty_payment')!;
  expect(payment).toMatchObject({ from: 'player:p1', to: 'player:p0', chips: 75, cashCents: 0 });
  expect(result.transfers.some(entry => entry.kind === 'bounty')).toBe(false);
  expect(() => verifyTransfers(before, room, result.transfers.map(entry => entry === payment ? { ...entry, cashCents: 75 } : entry)))
    .toThrow('automatic bounty');
  const view = roomView(room, 'p1', new Set());
  expect(view.hand).not.toHaveProperty('deck');
  expect(view.players[0]!.cards).toEqual(['7c', '2d']);
  expect(view.players.map(player => [player.chipNet, player.net])).toEqual([[95, 95], [-95, -95]]);
  const chat = send(room, 'p0', { type: 'chat', message: 'No second payment' });
  expect(chat.transfers).toEqual([]);
  expect(chat.room.hand).toEqual(room.hand);
  const closed = send(chat.room, 'p0', { type: 'close' });
  expect(closed.room.players.map(player => player.cashOuts)).toEqual([1095, 905]);
});

test('insufficient stacks pay available chips and retain an explicit zero-sum unpaid remainder', () => {
  const result = send(table(1500), 'p1', { type: 'act', action: 'fold' });
  expect(result.room.players.map(player => [player.stack, player.bountyNet])).toEqual([[2000, 520], [0, -520]]);
  expect(result.room.hand!.bounty).toMatchObject({ totalPaid: 980, payments: { p1: 980 }, totalAmount: 1500 });
  expect(result.transfers.filter(entry => entry.kind === 'bounty').map(entry => entry.chips)).toEqual([520]);
  expect(result.transfers.filter(entry => entry.kind === 'bounty_payment').map(entry => entry.chips)).toEqual([980]);
  const funded = send(result.room, 'p1', { type: 'fund', amount: 1000 }).room;
  const approved = send(funded, 'p0', { type: 'approve', requestId: funded.requests.at(-1)!.id, approve: true });
  expect(approved.room.players[1]).toMatchObject({ stack: 1000, bountyNet: -520 });
  expect(approved.transfers.some(entry => entry.kind === 'bounty_payment')).toBe(false);
});

test('legacy active hands and obligations remain frozen while only future hands switch to automatic chips', () => {
  const old = table();
  old.schemaVersion = 7;
  delete old.hand!.rules.bountySettlement;
  delete old.nextHandRules.bountySettlement;
  old.players[0]!.bountyNet = 50;
  old.players[1]!.bountyNet = -50;
  const snapshot = structuredClone(old);
  const normalized = normalizeRoom(structuredClone(old));
  expect(normalized.schemaVersion).toBe(ROOM_SCHEMA_VERSION);
  expect(normalized.hand!.rules.bountySettlement).toBe('obligation');
  expect(normalized.nextHandRules.bountySettlement).toBe('chips');
  const legacy = send(old, 'p1', { type: 'act', action: 'fold' });
  expect(old).toEqual(snapshot);
  expect(legacy.room.players.map(player => [player.stack, player.bountyNet])).toEqual([[1020, 125], [980, -125]]);
  expect(legacy.room.hand!.bounty!.payments).toBeUndefined();
  const next = send(legacy.room, 'p0', { type: 'deal' });
  expect(next.room.hand!.rules.bountySettlement).toBe('chips');
  expect(next.room.players.map(player => player.bountyNet)).toEqual([125, -125]);
});

test('legacy history is projected without rewriting original bounty metadata', () => {
  const history: HandHistory = {
    id: 'old', number: 1, rules: { ...defaultHandRules(settings), sevenDeuceBounty: 75 },
    board: [], boards: [[]], runoutBoards: [[[]]], runoutCount: 1, rabbitBoards: null,
    bounty: { winnerId: 'p0', payerIds: ['p1'], amount: 75, totalAmount: 75 }, buttonSeat: 0,
    pot: 40, completedAt: now, showdown: false, results: [], revealed: { p0: ['7c', '2d'] },
    balanceAfter: { p0: 1020, p1: 980 }, bountyAfter: { p0: 75, p1: -75 },
  };
  delete history.rules.bountySettlement;
  const original = JSON.stringify(history);
  const normalized = normalizeHistory(history);
  expect(normalized.rules.bountySettlement).toBe('obligation');
  expect(normalized.bounty).toEqual(history.bounty);
  expect(JSON.stringify(history)).toBe(original);
  expect(normalizeHistory(normalized)).toEqual(normalized);
});

let db: Database;
beforeAll(async () => { db = await openDatabase({ directory: ':memory:' }); });
afterAll(async () => { await db.close(); });
test('automatic transfers, snapshot, immutable history, command replay and audit commit or roll back together', async () => {
  const store = new Store(db);
  const host = (await store.createIdentity('Automatic host')).user;
  const payer = (await store.createIdentity('Automatic payer')).user;
  let room = await store.create(host, { name: 'Atomic bounty', buyIn: 1000, settings, commandId: randomUUID() });
  const execute = async (actor: string, command: Command, id = randomUUID()) =>
    store.execute(room.id, actor, id, command, room.version);
  room = (await execute(payer.id, { type: 'join', name: payer.name })).room;
  room = (await execute(payer.id, { type: 'fund', amount: 1000 })).room;
  room = (await execute(host.id, { type: 'approve', requestId: room.requests.at(-1)!.id, approve: true })).room;
  room = (await execute(host.id, { type: 'next_hand', rules: { ...defaultHandRules(settings), sevenDeuceBounty: 75 } })).room;
  const shuffle = vi.spyOn(cardEngine, 'shuffleDeck').mockReturnValueOnce(deck);
  try { room = (await execute(host.id, { type: 'deal' })).room; } finally { shuffle.mockRestore(); }
  room = (await execute(host.id, { type: 'act', action: 'raise', amount: 60 })).room;
  const before = structuredClone(room);
  const ledger = await store.ledger(room.id);
  const fail = vi.spyOn(stats, 'recordPlayerStats').mockRejectedValueOnce(new Error('Synthetic atomic failure'));
  try { await expect(execute(payer.id, { type: 'act', action: 'fold' })).rejects.toThrow('Synthetic atomic failure'); }
  finally { fail.mockRestore(); }
  expect(await store.getRoom(room.id)).toEqual(before);
  expect(await store.ledger(room.id)).toEqual(ledger);
  const key = randomUUID();
  room = (await execute(payer.id, { type: 'act', action: 'fold' }, key)).room;
  const retry = await store.execute(room.id, payer.id, key, { type: 'act', action: 'fold' }, before.version);
  expect(retry.duplicate).toBe(true);
  expect((await store.ledger(room.id)).entries.filter(entry => entry.kind === 'bounty_payment')).toHaveLength(1);
  const restored = await new Store(db).getRoom(room.id);
  expect(restored).toEqual(room);
  expect((await store.hands(room.id)).entries[0]!.bounty).toEqual(room.hand!.bounty);
  expect((await store.verifyAudit(room.id)).valid).toBe(true);
});
