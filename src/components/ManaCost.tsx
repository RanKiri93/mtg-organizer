// Mana symbols use Scryfall's symbol SVGs: "{2/U}" → https://svgs.scryfall.io/card-symbols/2U.svg
const symbolUrl = (symbol: string) => `https://svgs.scryfall.io/card-symbols/${symbol.replace(/[{}/]/g, '').toUpperCase()}.svg`;

export function ManaCost({ cost, size = 16 }: { cost: string; size?: number }) {
  if (!cost) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {cost.split(' // ').map((half, i) => (
        <span key={i} className="inline-flex items-center gap-0.5">
          {i > 0 && <span className="px-1 text-muted">//</span>}
          {(half.match(/\{[^}]+\}/g) ?? []).map((s, j) => (
            <img key={j} src={symbolUrl(s)} alt={s} width={size} height={size} loading="lazy" />
          ))}
        </span>
      ))}
    </span>
  );
}
