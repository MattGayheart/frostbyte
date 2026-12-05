// The line icons from the design prototype. They take their color from the text around them.

import type { ReactNode } from 'react'

interface IconProps {
  size?: number
  className?: string
}

function Svg({
  size = 18,
  className,
  width = 2,
  children,
}: IconProps & { width?: number; children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

/** The FrostByte mark: an arrow coming down onto a line. */
export function DownloadMark(props: IconProps) {
  return (
    <Svg width={2.4} {...props}>
      <path d="M12 4v11" />
      <path d="M7 11l5 5 5-5" />
      <path d="M5 20h14" />
    </Svg>
  )
}

export function SlidersIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 6h9" />
      <path d="M19 6h1" />
      <circle cx="16" cy="6" r="2.5" />
      <path d="M4 12h3" />
      <path d="M13 12h7" />
      <circle cx="10" cy="12" r="2.5" />
      <path d="M4 18h10" />
      <path d="M20 18h0" />
      <circle cx="17" cy="18" r="2.5" />
    </Svg>
  )
}

export function WarningIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3l10 18H2z" />
      <path d="M12 10v5" />
      <path d="M12 18v.5" />
    </Svg>
  )
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg width={2.4} {...props}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  )
}

export function ClockIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </Svg>
  )
}
