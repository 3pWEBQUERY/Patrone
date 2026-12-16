import type { MetadataRoute } from 'next';

/** Name and icon when Aera is added to a phone's home screen (F-68). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Aera',
    short_name: 'Aera',
    start_url: '/',
    display: 'browser',
    background_color: '#fbf7ef',
    theme_color: '#fbf7ef',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
