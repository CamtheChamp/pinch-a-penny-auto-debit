import { ImageResponse } from 'next/og'

// iOS home-screen icon (iOS ignores SVG icons). Same mark as app/icon.svg.
export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0078D4' }}>
        <svg width="120" height="120" viewBox="0 0 64 64">
          <path d="M14 33.5 27.5 47 50 20" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    ),
    size,
  )
}
