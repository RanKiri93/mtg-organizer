import { describe, expect, it } from 'vitest';
import type { Deck, OwnedCard } from '../../data/db';
import { backupFileName, describeBackup, describePlan, makeBackup, parseBackup, planIsEmpty, planRestore } from '../backup';

const deck = (id: string, updatedAt: number, name = id): Deck => ({
  id,
  name,
  format: 'modern',
  archetype: '',
  description: '',
  main: [{ name: 'Island', quantity: 60 }],
  side: [],
  gamePlan: '',
  mulligan: '',
  sideboardGuides: [],
  createdAt: 1,
  updatedAt,
});
const owned = (name: string, quantity: number, updatedAt?: number): OwnedCard => ({ key: name.toLowerCase(), name, quantity, updatedAt });
const empty = { decks: [], collection: [], wishlist: [], chats: [] };

describe('backup files', () => {
  it('reads back what was saved', () => {
    const b = makeBackup({ ...empty, decks: [deck('a', 5)], collection: [owned('Island', 4, 2)] }, 100);
    expect(parseBackup(JSON.stringify(b))).toEqual(b);
  });

  it('refuses files that are not backups, or are from a newer app', () => {
    expect(() => parseBackup('4 Lightning Bolt')).toThrow(/isn't a Planeswalk backup/);
    expect(() => parseBackup('{"decks":[]}')).toThrow(/isn't a Planeswalk backup/);
    expect(() => parseBackup('{"app":"planeswalk","version":99}')).toThrow(/newer version/);
  });

  it('leaves out damaged items instead of failing the whole file', () => {
    const text = JSON.stringify({
      app: 'planeswalk',
      version: 1,
      savedAt: 1,
      decks: [deck('a', 5), { id: 'b', name: 'No lists' }, null],
      collection: [owned('Island', 4), { key: 'x', name: 'X', quantity: 'two' }, owned('Gone', 0)],
    });
    const b = parseBackup(text);
    expect(b.decks.map((d) => d.id)).toEqual(['a']);
    expect(b.collection.map((c) => c.name)).toEqual(['Island']);
    expect(b.wishlist).toEqual([]);
    expect(b.chats).toEqual([]);
  });

  it('names the file by the day it was saved', () => {
    expect(backupFileName(new Date(2026, 11, 9, 23, 30).getTime())).toBe('planeswalk-backup-2026-12-09.json');
  });
});

describe('restoring', () => {
  it('brings back what is missing and never replaces anything newer here', () => {
    const backup = makeBackup({
      ...empty,
      decks: [deck('gone', 5), deck('older-here', 9, 'Backup name'), deck('newer-here', 3), deck('same', 4)],
      collection: [owned('Island', 4, 10), owned('Bolt', 2, 10), owned('Thoughtseize', 1, 10), owned('Forest', 7, 10)],
    });
    const plan = planRestore(backup, {
      ...empty,
      decks: [deck('older-here', 2, 'Old name'), deck('newer-here', 8), deck('same', 4)],
      // Bolt: changed here after the backup. Thoughtseize: saved before sync, so no time. Forest: same count.
      collection: [owned('Bolt', 3, 20), owned('Thoughtseize', 3), owned('Forest', 7, 1)],
    });
    expect(plan.decks.add.map((d) => d.id)).toEqual(['gone']);
    expect(plan.decks.update.map((d) => d.name)).toEqual(['Backup name']);
    expect(plan.decks.keep).toBe(2);
    expect(plan.collection.add.map((c) => c.name)).toEqual(['Island']);
    expect(plan.collection.update.map((c) => c.name)).toEqual(['Thoughtseize']);
    expect(plan.collection.keep).toBe(2);
    expect(describePlan(plan)).toEqual(['Decks: 1 brought back, 1 updated to the backup\'s newer copy', 'Collection cards: 1 brought back, 1 updated to the backup\'s newer copy']);
  });

  it('has nothing to do when the backup holds nothing new', () => {
    const data = { ...empty, decks: [deck('a', 5)], collection: [owned('Island', 4, 1)] };
    const plan = planRestore(makeBackup(data), data);
    expect(planIsEmpty(plan)).toBe(true);
    expect(describePlan(plan)).toEqual([]);
  });

  it('takes the newest copy when a file repeats a deck', () => {
    const plan = planRestore(makeBackup({ ...empty, decks: [deck('a', 5, 'Old'), deck('a', 9, 'New')] }), empty);
    expect(plan.decks.add.map((d) => d.name)).toEqual(['New']);
  });

  it('sums up a backup for the player', () => {
    expect(describeBackup({ decks: [deck('a', 1)], collection: [owned('Island', 4), owned('Bolt', 1)], wishlist: [] })).toBe('1 deck, 5 cards in your collection');
  });
});
