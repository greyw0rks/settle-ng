import type { NextConfig } from 'next';

const config: NextConfig = {
  async redirects() {
    return [
      {
        // The ERC-8004 registry already points to /agent.json on this hostname.
        source: '/:path((?!agent\\.json$).*)',
        has: [{ type: 'host', value: 'settle-ng-eta.vercel.app' }],
        destination: 'https://settlengx.vercel.app/:path',
        permanent: false,
      },
    ];
  },
};

export default config;
