import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: [
    '@twiggy/agent',
    '@twiggy/config',
    '@twiggy/contracts',
    '@twiggy/domain',
  ],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.jsx': ['.tsx', '.jsx'],
    };
    return config;
  },
};

export default nextConfig;
