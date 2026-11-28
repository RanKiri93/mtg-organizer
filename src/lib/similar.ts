import type { Card } from './scryfall';

// Scryfall's community "oracle tags" describe what a card does; we guess a
// card's role from its text and ask for other cards with the same tag.
const ROLES: [RegExp, string][] = [
  [/\bcounter target\b/i, 'counterspell'],
  [/\bdestroy all\b|\bexile all\b|damage to each creature/i, 'sweeper'],
  [/damage to (any target|target creature|target player)/i, 'burn'],
  [/\b(destroy|exile) target\b|gets? -\d+\/-\d+/i, 'removal'],
  [/target (player|opponent) (reveals|discards)/i, 'discard'],
  [/search your library for an? card/i, 'tutor'],
  [/add \{[WUBRGC]\}|search your library for an? (basic )?land/i, 'ramp'],
];

const quote = (name: string) => `!"${name.split(' // ')[0].replace(/"/g, '')}"`;

/** A Scryfall query for cards that could replace `card` in a deck of these colors and format. */
export function similarQuery(card: Card, deckColors: string[], format: string): string {
  const id = deckColors.length ? `id<=${deckColors.join('').toLowerCase()}` : 'id:c';
  const legal = format === 'other' ? '' : `f:${format}`;
  const base = [id, legal, `-${quote(card.name)}`].filter(Boolean).join(' ');
  const front = card.typeLine.split('//')[0];

  if (front.includes('Land')) {
    const makes = card.colors.length ? card.colors : deckColors;
    const produces = makes.length ? `(${makes.map((c) => `produces:${c.toLowerCase()}`).join(' or ')})` : '';
    return `t:land -t:basic ${produces} ${base}`.trim();
  }

  const mv = Math.floor(card.cmc);
  const text = card.oracleText;
  if (/\bdraw a card\b/i.test(text) && mv <= 2 && !front.includes('Creature')) return `otag:cantrip mv<=${mv + 1} ${base}`;
  const role = ROLES.find(([re]) => re.test(text))?.[1];
  if (role) return `otag:${role} mv<=${mv + 1} ${base}`;

  const type = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment'].find((t) => front.includes(t));
  return `${type ? `t:${type.toLowerCase()} ` : ''}mv=${mv} ${base}`;
}
