import type { SideboardGuide } from '../../data/db';
import { playableGuides } from '../../lib/guides';

/** Which game of the match to try: the main deck, or the deck after sideboarding for a matchup. Hidden when there are no plans. */
export function GamePicker({ guides, value, onChange }: { guides: SideboardGuide[]; value: string | undefined; onChange: (guideId: string | undefined) => void }) {
  const options = playableGuides(guides);
  if (!options.length) return null;
  return (
    <select
      aria-label="Deck to play: main deck, or after sideboarding"
      className="min-h-11 max-w-full cursor-pointer truncate rounded-full border border-line bg-ink px-4 text-[15px] text-bone"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">Game 1: main deck</option>
      <optgroup label="After sideboarding">
        {options.map((g) => (
          <option key={g.id} value={g.id}>{`Sideboarded vs ${g.opponent}`}</option>
        ))}
      </optgroup>
    </select>
  );
}
