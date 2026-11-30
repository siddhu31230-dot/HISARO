import React from 'react';

export default function HisaroLogo({
  size = 'md',
  inverted = false,
  showTagline = false,
  subtitle = 'Your Business. Your Language. Your Voice.',
}) {
  const sizes = {
    sm: { box: 'h-9 w-9 rounded-xl', icon: 'h-5 w-5', title: 'text-base', sub: 'text-[10px]' },
    md: { box: 'h-10 w-10 rounded-xl', icon: 'h-6 w-6', title: 'text-lg', sub: 'text-[11px]' },
    lg: { box: 'h-12 w-12 rounded-2xl', icon: 'h-7 w-7', title: 'text-2xl', sub: 'text-xs' },
  };
  const s = sizes[size] || sizes.md;

  return (
    <div className="inline-flex items-center gap-3">
      <div
        className={`flex shrink-0 items-center justify-center shadow-sm ${s.box} ${
          inverted
            ? 'bg-white/15 text-white ring-1 ring-white/25'
            : 'bg-gradient-to-br from-[#14532D] to-[#16A34A] text-white'
        }`}
      >
        {/* Accounting ledger + voice wave emblem */}
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={s.icon}
          aria-hidden="true"
        >
          <rect
            x="4"
            y="5"
            width="24"
            height="22"
            rx="5"
            stroke="currentColor"
            strokeWidth="2"
            strokeOpacity="0.9"
          />
          <path
            d="M10 18V14M14 21V11M18 19V13M22 17V15"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div>
        <span
          className={`block font-extrabold tracking-tight ${s.title} ${
            inverted ? 'text-white' : 'text-[#14532D] dark:text-emerald-300'
          }`}
        >
          HISARO
        </span>
        {showTagline && (
          <span
            className={`block font-medium ${s.sub} ${
              inverted ? 'text-emerald-100/90' : 'text-slate-500 dark:text-emerald-200/70'
            }`}
          >
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
