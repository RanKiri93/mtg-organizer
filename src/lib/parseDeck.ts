export interface DeckEntry {
  quantity: number;
  name: string;
}

export interface ParsedDeck {
  main: DeckEntry[];
  side: DeckEntry[];
  /** Lines that were neither a card nor a section header. */
  unparsed: string[];
}

const SIDEBOARD_HEADER = /^(sideboard|side ?board)\s*(\(\d+\))?:?\s*$/i;
const SECTION_HEADER =
  /^(deck|commander|companion|main ?deck|main(board)?|creatures?|instants?|sorcer(y|ies)|artifacts?|enchantments?|planeswalkers?|battles?|lands?|spells?|other)\s*(\(\d+\))?:?\s*$/i;
// "4 Lightning Bolt", "4x Lightning Bolt", "SB: 2 Blood Moon",
// "4 Lightning Bolt (2X2) 117" (Arena/Moxfield set + collector number suffix).
const CARD_LINE = /^(SB:\s*)?(\d+)\s*x?\s+(.+?)(?:\s+\([A-Z0-9]{2,6}\)(?:\s+\S+)?)?(?:\s+\*[A-Z]+\*)?\s*$/i;

interface Line {
  text: string;
  block: number;
}

export function parseDeck(text: string): ParsedDeck {
  const lines: Line[] = [];
  let block = 0;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t) {
      if (lines.length && lines[lines.length - 1].block === block) block++;
      continue;
    }
    if (t.startsWith('//') || t.startsWith('#')) continue;
    lines.push({ text: t, block });
  }

  const hasSideHeader = lines.some((l) => SIDEBOARD_HEADER.test(l.text));
  const hasSections = lines.some((l) => SECTION_HEADER.test(l.text));
  // MTGO / MTGGoldfish exports have no headers: the block after the last blank line is the sideboard.
  const lastBlock = lines.length ? lines[lines.length - 1].block : 0;
  const implicitSideBlock = !hasSideHeader && !hasSections && lastBlock > 0 ? lastBlock : -1;

  const main = new Map<string, number>();
  const side = new Map<string, number>();
  const unparsed: string[] = [];
  let inSide = false;

  for (const { text: line, block: b } of lines) {
    if (SIDEBOARD_HEADER.test(line)) {
      inSide = true;
      continue;
    }
    if (SECTION_HEADER.test(line)) {
      inSide = false;
      continue;
    }
    const match = CARD_LINE.exec(line);
    if (!match) {
      unparsed.push(line);
      continue;
    }
    const [, sbPrefix, qty, name] = match;
    const target = sbPrefix || inSide || b === implicitSideBlock ? side : main;
    const clean = name.replace(/\s+/g, ' ').replace(/\s*\/\/\s*/g, ' // ').trim();
    target.set(clean, (target.get(clean) ?? 0) + Number(qty));
  }

  const toList = (m: Map<string, number>) => [...m].map(([name, quantity]) => ({ name, quantity }));
  return { main: toList(main), side: toList(side), unparsed };
}

export function formatDeck(main: DeckEntry[], side: DeckEntry[]): string {
  const lines = main.map((e) => `${e.quantity} ${e.name}`);
  if (side.length) lines.push('', 'Sideboard', ...side.map((e) => `${e.quantity} ${e.name}`));
  return lines.join('\n');
}
