import React from 'react';

export function StatusAlert({
  variant = 'error',
  title,
  message,
  onRetry,
}: {
  variant?: 'error' | 'info' | 'success';
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const styles =
    variant === 'success'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
      : variant === 'info'
        ? 'border-sky-500/30 bg-sky-500/10 text-sky-100'
        : 'border-rose-500/30 bg-rose-500/10 text-rose-100';

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 text-sm ${styles}`}
    >
      <div>
        {title ? <p className="font-semibold">{title}</p> : null}
        <p className={title ? 'mt-0.5 opacity-90' : ''}>{message}</p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-current/40 px-3 py-1.5 text-xs font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
