import { createBrowserRouter } from 'react-router';
import { Layout } from './components/Layout';
import { DeckLibrary } from './pages/DeckLibrary';
import { DeckPage } from './pages/DeckPage';
import { DeckEditor } from './pages/DeckEditor';
import { BuildStart } from './pages/BuildStart';
import { CollectionPage } from './pages/CollectionPage';
import { WishlistPage } from './pages/WishlistPage';
import { RegistrationSheet } from './pages/RegistrationSheet';
import { SideboardSheet } from './pages/SideboardSheet';
import { ProxySheet } from './pages/ProxySheet';
import { PlaytestPage } from './pages/PlaytestPage';
import { VersusPage } from './pages/VersusPage';
import { MatchPage } from './pages/MatchPage';
import { ResultsPage } from './pages/ResultsPage';
import { ComparePage } from './pages/ComparePage';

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
      { path: '/decks/:id/sideboard', element: <SideboardSheet /> },
      { path: '/decks/:id/proxies', element: <ProxySheet /> },
      { path: '/decks/:id/playtest', element: <PlaytestPage /> },
      { path: '/decks/:id/match', element: <MatchPage /> },
      { path: '/decks/:id/vs', element: <VersusPage /> },
      { path: '/decks/:id/compare', element: <ComparePage /> },
      { path: '/collection', element: <CollectionPage /> },
      { path: '/results', element: <ResultsPage /> },
      { path: '/wishlist', element: <WishlistPage /> },
    ],
  },
]);
