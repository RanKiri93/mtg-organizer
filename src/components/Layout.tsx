import { NavLink, Outlet } from 'react-router';
import { AccountButton } from './Account';
import { UpdateBanner } from './UpdateBanner';
import { BackupButton } from './BackupDialog';

const links = [
  { to: '/', label: 'Decks', end: true },
  { to: '/collection', label: 'Collection' },
  { to: '/wishlist', label: 'Wish list' },
  { to: '/decks/new', label: 'New deck' },
];

export function Layout() {
  return (
    <div className="min-h-dvh pt-[env(safe-area-inset-top,0px)] pb-[calc(48px+env(safe-area-inset-bottom,0px))]">
      {/* Phones: logo and account on one row, the nav as a full-width row below. */}
      <header className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-6 sm:py-5">
        <NavLink to="/" className="order-1 mr-auto flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-bone no-underline">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z" />
          </svg>
          Planeswalk
        </NavLink>
        <nav aria-label="Main" className="order-3 flex gap-1 max-sm:w-full max-sm:justify-between sm:order-2">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) =>
                `rounded-full px-4 py-2.5 text-[15px] no-underline transition-colors max-sm:px-2.5 max-sm:text-[14px] ${
                  isActive ? 'bg-bone font-semibold text-ink' : 'text-soft hover:bg-panel'
                }`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="order-2 sm:order-3">
          <AccountButton />
        </div>
      </header>
      <UpdateBanner />
      <main className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <Outlet />
      </main>
      <footer className="mx-auto mt-12 flex print:hidden max-w-[1200px] justify-center px-4 sm:px-6">
        <BackupButton />
      </footer>
    </div>
  );
}
