import React from 'react';

export function EarSubMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="earsub-mark-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0F766E" />
          <stop offset="100%" stopColor="#115E59" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="116" height="116" rx="28" fill="url(#earsub-mark-bg)" />
      <path
        d="M32 68 V58 C32 39 46 26 64 26 C82 26 96 39 96 58 V68"
        fill="none"
        stroke="#F0FDFA"
        strokeWidth="8.5"
        strokeLinecap="round"
      />
      <rect x="24" y="62" width="15" height="30" rx="7.5" fill="#F0FDFA" />
      <rect x="89" y="62" width="15" height="30" rx="7.5" fill="#F0FDFA" />
      <rect x="49" y="66" width="6" height="22" rx="3" fill="#5EEAD4" />
      <rect x="61" y="54" width="6" height="44" rx="3" fill="#FFFFFF" />
      <rect x="73" y="62" width="6" height="30" rx="3" fill="#5EEAD4" />
    </svg>
  );
}
