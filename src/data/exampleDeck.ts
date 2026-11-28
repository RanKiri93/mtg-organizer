import { parseDeck } from '../lib/parseDeck';
import { createDeck, ensureCards } from './repo';

const LIST = `4 Ragavan, Nimble Pilferer
4 Dragon's Rage Channeler
4 Murktide Regent
2 Brazen Borrower
4 Lightning Bolt
4 Counterspell
4 Consider
4 Unholy Heat
3 Spell Pierce
3 Serum Visions
2 Fire // Ice
4 Mishra's Bauble
4 Scalding Tarn
2 Polluted Delta
2 Bloodstained Mire
3 Steam Vents
2 Spirebluff Canal
1 Fiery Islet
3 Island
1 Mountain

Sideboard
2 Blood Moon
2 Mystical Dispute
2 Dress Down
2 Force of Negation
2 Abrade
2 Unlicensed Hearse
1 Brotherhood's End
2 Spell Snare`;

/** Adds a fully filled-in sample deck (notes and sideboard guides included) and returns its id. */
export async function createExampleDeck(): Promise<string> {
  const { main, side } = parseDeck(LIST);
  await ensureCards([...main, ...side].map((e) => e.name));
  return createDeck({
    name: 'Izzet Murktide (example)',
    format: 'modern',
    archetype: 'Tempo',
    description: 'Cheap threats, cheap interaction, one enormous delve dragon.',
    main,
    side,
    coverCard: 'Murktide Regent',
    gamePlan:
      'Land a 1-drop threat on turn 1 and protect it.\nUse cheap spells to fill the graveyard for delve.\nCast Murktide on turn 3–4 and hold up Counterspell.',
    mulligan: 'Keep 1-landers only with Ragavan and two cantrips on the play. Send back hands with no early action.',
    sideboardGuides: [
      {
        id: crypto.randomUUID(),
        opponent: 'Living End',
        in: [
          { name: 'Force of Negation', quantity: 2 },
          { name: 'Mystical Dispute', quantity: 2 },
          { name: 'Unlicensed Hearse', quantity: 2 },
        ],
        out: [
          { name: 'Brazen Borrower', quantity: 1 },
          { name: 'Fire // Ice', quantity: 2 },
          { name: 'Unholy Heat', quantity: 3 },
        ],
        notes: 'Keep counters up for the cascade turn. Hearse is your graveyard answer before they go off.',
      },
      {
        id: crypto.randomUUID(),
        opponent: 'Amulet Titan',
        in: [
          { name: 'Blood Moon', quantity: 2 },
          { name: 'Force of Negation', quantity: 2 },
        ],
        out: [
          { name: 'Fire // Ice', quantity: 2 },
          { name: 'Unholy Heat', quantity: 2 },
        ],
        notes: 'Blood Moon shuts off their bounce lands. Spend counters on Titan and Scapeshift, not ramp.',
      },
    ],
  });
}
