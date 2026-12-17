import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: Array<string | undefined | null | false>) {
  return twMerge(clsx(inputs));
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-md border border-[var(--dp-border)] bg-[var(--dp-surface)]',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'border-b border-[var(--dp-border)] px-4 py-3',
        className,
      )}
      {...props}
    />
  );
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4', className)} {...props} />;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function Button({
  className,
  variant = 'primary',
  size = 'md',
  type = 'button',
  ...props
}: ButtonProps) {
  const variants = {
    primary:
      'bg-[var(--dp-accent)] text-white hover:bg-[var(--dp-accent-hover)] disabled:opacity-50',
    secondary:
      'bg-[var(--dp-surface-subtle)] text-[var(--dp-text)] hover:bg-[var(--dp-surface-hover)] disabled:opacity-50',
    outline:
      'border border-[var(--dp-border)] bg-[var(--dp-surface)] text-[var(--dp-text)] hover:bg-[var(--dp-surface-hover)] hover:border-[var(--dp-border-strong)] disabled:opacity-50',
    danger:
      'bg-[var(--dp-error)] text-white hover:opacity-90 disabled:opacity-50',
    ghost:
      'text-[var(--dp-text-secondary)] hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text)] disabled:opacity-50',
  };
  const sizes = {
    xs: 'h-7 px-2.5 text-xs',
    sm: 'h-8 px-3 text-xs',
    md: 'h-8.5 px-3.5 text-[13px]',
    lg: 'h-9 px-4 text-sm',
  };

  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-8.5 w-full rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg)] px-3 text-[13px] text-[var(--dp-text)] placeholder:text-[var(--dp-text-muted)] focus:border-[var(--dp-accent)] focus:outline-none',
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-8.5 w-full rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg)] px-3 text-[13px] text-[var(--dp-text)] focus:border-[var(--dp-accent)] focus:outline-none',
        className,
      )}
      {...props}
    />
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  let tone = 'bg-[var(--dp-surface-subtle)] text-[var(--dp-text-secondary)] border-[var(--dp-border)]';
  let dot = 'bg-[var(--dp-text-muted)]';

  if (['running', 'succeeded', 'active', 'completed', 'healthy', 'verified'].includes(s)) {
    tone = 'bg-[var(--dp-success-soft)] text-[var(--dp-success)] border-transparent';
    dot = 'bg-[var(--dp-success)]';
  } else if (['building', 'deploying', 'health_checking', 'queued', 'provisioning', 'pending_dns', 'pending'].includes(s)) {
    tone = 'bg-[var(--dp-warning-soft)] text-[var(--dp-warning)] border-transparent';
    dot = 'bg-[var(--dp-warning)]';
  } else if (['failed', 'error', 'degraded', 'stopped', 'revoked'].includes(s)) {
    tone = 'bg-[var(--dp-error-soft)] text-[var(--dp-error)] border-transparent';
    dot = 'bg-[var(--dp-error)]';
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium capitalize leading-4',
        tone,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', dot)} />
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function AlertBanner({
  variant = 'error',
  children,
  className,
}: {
  variant?: 'error' | 'warning' | 'success' | 'info';
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    error: 'border-[var(--dp-error)]/30 bg-[var(--dp-error-soft)] text-[var(--dp-error)]',
    warning: 'border-[var(--dp-warning)]/30 bg-[var(--dp-warning-soft)] text-[var(--dp-warning)]',
    success: 'border-[var(--dp-success)]/30 bg-[var(--dp-success-soft)] text-[var(--dp-success)]',
    info: 'border-[var(--dp-accent)]/30 bg-[var(--dp-accent-soft)] text-[var(--dp-accent)]',
  };
  return (
    <div className={cn('rounded-md border px-3.5 py-2.5 text-xs', styles[variant], className)}>
      {children}
    </div>
  );
}

export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return <table className={cn('w-full border-collapse text-left text-xs', className)} {...props} />;
}

export function Th({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        'border-b border-[var(--dp-border)] bg-[var(--dp-surface-subtle)] px-4 py-2.5 text-[11px] font-medium uppercase tracking-wider text-[var(--dp-text-secondary)]',
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        'border-b border-[var(--dp-border)] px-4 py-2.5 text-[12.5px] text-[var(--dp-text)]',
        className,
      )}
      {...props}
    />
  );
}
