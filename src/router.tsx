import { createBrowserRouter } from 'react-router';
import { Layout } from './components/Layout';
import { DeckLibrary } from './pages/DeckLibrary';
import { DeckPage } from './pages/DeckPage';
import { DeckEditor } from './pages/DeckEditor';
import { BuildStart } from './pages/BuildStart';
import { CollectionPage } from './pages/CollectionPage';
import { WishlistPage } from './pages/WishlistPage';
import { RegistrationSheet } from './pages/RegistrationSheet';
import { PlaytestPage } from './pages/PlaytestPage';
import { VersusPage } from './pages/VersusPage';

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <DeckLibrary /> },
      { path: '/decks/new', element: <DeckEditor /> },
      { path: '/decks/build', element: <BuildStart /> },
      { path: '/decks/:id', element: <DeckPage /> },
      { path: '/decks/:id/edit', element: <DeckEditor /> },
      { path: '/decks/:id/sheet', element: <RegistrationSheet /> },
      { path: '/decks/:id/playtest', element: <PlaytestPage /> },
      { path: '/decks/:id/vs', element: <VersusPage /> },
      { path: '/collection', element: <CollectionPage /> },
      { path: '/wishlist', element: <WishlistPage /> },
    ],
  },
]);
