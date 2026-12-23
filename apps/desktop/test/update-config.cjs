// "Franx Prueba": la misma app con otro nombre, para ensayar actualizaciones (test/update.ts). Uso: VERSION=1.0.1 npx electron-builder --win nsis --x64 --publish never --config test/update-config.cjs
const { build } = require('../package.json');
const version = process.env.VERSION;
module.exports = {
  ...build,
  appId: 'com.franx.prueba',
  productName: 'Franx Prueba',
  extraMetadata: { name: 'franx-prueba', productName: 'Franx Prueba', version },
  compression: 'store',
  directories: { output: `dist/prueba/${version}` },
  publish: { provider: 'generic', url: 'http://127.0.0.1:18765' },
  nsis: { ...build.nsis, shortcutName: 'Franx Prueba', uninstallDisplayName: 'Franx Prueba', createDesktopShortcut: false },
};
