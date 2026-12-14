import type { MetadataRoute } from 'next'

// PWA manifest: lets staff "Add to Home Screen" so Tasks opens like an app
// (full screen, own icon). Starts on My Tasks, the screen techs use most.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'PennyWise Tasks',
    short_name: 'Tasks',
    description: 'Store tasks, service calls and follow-ups',
    start_url: '/tasks/my',
    scope: '/',
    display: 'standalone',
    background_color: '#F3F2F1',
    theme_color: '#0078D4',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  }
}
