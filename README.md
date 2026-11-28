# Planeswalk — MTG deck organizer

Personal organizer for constructed Magic decks: stats, draw odds, sideboard guides and strategy notes, with a card-art-forward ("Gallery") design.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # parser + probability tests
npm run build
```

- Card data and art come from the [Scryfall API](https://scryfall.com/docs/api) and are cached in the browser.
- Decks and collection live in the browser's IndexedDB (`src/data/db.ts`). All UI code goes through `src/data/repo.ts`, so storage can later move to an online service.
- Design mockups: https://claude.ai/artifact/8UWTEDizTbxh8Cw9PxgGTR
