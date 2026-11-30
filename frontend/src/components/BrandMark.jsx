export default function BrandMark({ className = 'h-7 w-7', ...props }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect
        x="5"
        y="4"
        width="21"
        height="24"
        rx="3"
        fill="var(--color-surface)"
        stroke="var(--color-primary)"
        strokeWidth="2"
      />
      <line
        x1="10"
        y1="4.5"
        x2="10"
        y2="27.5"
        stroke="var(--color-primary)"
        strokeWidth="1.6"
      />
      <path
        d="M18.5 3.2 L23.5 3.2 L23.5 14 L21 11.8 L18.5 14 Z"
        fill="var(--stamp)"
      />
      <circle cx="14" cy="11" r="1.05" fill="var(--color-primary)" opacity="0.45" />
      <circle cx="14" cy="15.5" r="1.05" fill="var(--color-primary)" opacity="0.45" />
      <circle cx="18.5" cy="15.5" r="1.05" fill="var(--color-primary)" opacity="0.45" />
      <rect x="13" y="19.5" width="9.5" height="3.2" rx="1.2" fill="var(--marker)" />
      <line
        x1="13"
        y1="22.8"
        x2="22.5"
        y2="22.8"
        stroke="var(--marker-ink)"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}
