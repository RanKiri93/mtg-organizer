import { NavLink, Outlet } from 'react-router';

const links = [
  { to: '/', label: 'Decks', end: true },
  { to: '/collection', label: 'Collection' },
  { to: '/decks/new', label: 'New deck' },
];

export function Layout() {
  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
        <NavLink to="/" className="flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-bone no-underline">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z" />
          </svg>
          Planeswalk
        </NavLink>
        <nav aria-label="Main" className="flex flex-wrap gap-1">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) =>
                `rounded-full px-4 py-2.5 text-[15px] no-underline transition-colors ${
                  isActive ? 'bg-bone font-semibold text-ink' : 'text-soft hover:bg-panel'
                }`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
