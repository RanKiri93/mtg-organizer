import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { db } from '../db';
import { addToCollection, importCollection, undoImport } from '../repo';
import { ownedShards } from '../sync';

const stored = async () => Object.fromEntries((await db.collection.toArray()).map((r) => [r.name, r.quantity]));

it('imports a collection and takes it back', async () => {
  await addToCollection([
    { name: 'Opt', quantity: 4 },
    { name: 'Fury', quantity: 1 },
  ]);
  const before = await stored();
  const changes = await importCollection([{ name: 'Opt', quantity: 2 }, { name: 'Consider', quantity: 3 }], 'match');
  expect(await stored()).toEqual({ Opt: 2, Consider: 3 });
  await undoImport(changes);
  expect(await stored()).toEqual(before);
});

it('uploads many cards in at most 16 writes, losing none', () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({ key: `card ${i}`, name: `Card ${i}`, quantity: i % 5 }));
  const shards = ownedShards(rows, 7);
  expect(shards.size).toBeLessThanOrEqual(16);
  const all = Object.assign({}, ...[...shards.values()].map((s) => s.cards));
  expect(Object.keys(all)).toHaveLength(3000);
  expect(all['card 4']).toEqual({ name: 'Card 4', quantity: 4, updatedAt: 7 });
});
