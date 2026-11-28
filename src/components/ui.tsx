import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function Panel({ title, action, className = '', children }: { title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`min-w-0 rounded-[var(--radius-panel)] bg-panel p-5 sm:p-6 ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="m-0 font-display text-[22px] font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

type Variant = 'solid' | 'outline' | 'ghost';

const variants: Record<Variant, string> = {
  solid: 'bg-bone text-ink hover:bg-white',
  outline: 'border border-bone/40 bg-ink/40 text-bone hover:bg-bone/10',
  ghost: 'text-soft hover:bg-raised',
};

export function Button({ variant = 'solid', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[15px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Chip({ children }: { children: ReactNode }) {
  return <span className="rounded-full bg-bone/15 px-3 py-1.5 text-[13px] font-semibold backdrop-blur-md">{children}</span>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-panel)] bg-panel p-5">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="font-display text-[34px] font-extrabold sm:text-[44px] leading-tight tracking-tight">{value}</div>
      {sub && <div className="text-[13px] text-muted">{sub}</div>}
    </div>
  );
}

export const fieldClass =
  'w-full rounded-xl border border-line bg-ink px-3.5 py-2.5 text-[15px] text-bone placeholder:text-muted focus:border-mana-u focus:outline-none';

export const pct = (p: number) => `${Math.round(p * 100)}%`;
