import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import type { AppUpdater } from 'electron-updater';
import { UserError } from './errors.ts';

export interface Updates {
  version: string;
  /** Franx se acaba de abrir después de actualizarse. */
  updated: boolean;
  /** La versión nueva, o null si ya se tiene la última. */
  check(): Promise<{ version: string; size: number } | null>;
  download(progress: (pct: number) => void): Promise<void>;
  /** Cierra Franx e instala lo descargado en la misma carpeta, mostrando el avance; al final vuelve a abrir (installer.nsh). */
  install(): void;
}

/** Busca versiones nuevas en GitHub (package.json > build.publish). `test`: servidor simulado y carpeta de datos, solo en desarrollo. */
export function createUpdates(test?: { url: string; dir: string }): Updates {
  let updater: AppUpdater | null = null;
  const load = async (): Promise<AppUpdater> => {
    if (updater) return updater;
    const u = (await import('electron-updater')).default.autoUpdater;
    u.logger = null;
    u.autoDownload = false;
    u.autoInstallOnAppQuit = false; // solo instala cuando la persona lo pide
    u.requestHeaders = { 'x-user-staging-id': '' }; // la librería enviaría un número fijo por computadora
    if (test) {
      const config = join(test.dir, 'actualizacion.yml');
      writeFileSync(config, `provider: generic\nurl: ${test.url}\nupdaterCacheDirName: franx-prueba-updater\n`);
      u.updateConfigPath = config;
      u.forceDevUpdateConfig = true;
    }
    return (updater = u);
  };

  return {
    version: app.getVersion(),
    updated: process.argv.includes('--updated'),
    async check() {
      try {
        const r = await (await load()).checkForUpdates();
        return r?.isUpdateAvailable ? { version: r.updateInfo.version, size: r.updateInfo.files[0]?.size ?? 0 } : null;
      } catch { throw new UserError('No pude buscar actualizaciones. Revisa tu internet e inténtalo otra vez.'); }
    },
    async download(progress) {
      const u = await load();
      const on = (p: { percent: number }) => progress(Math.floor(p.percent));
      u.on('download-progress', on);
      try { await u.downloadUpdate(); } // comprueba que el archivo sea idéntico al publicado
      catch { throw new UserError('No se pudo descargar la actualización. Revisa tu internet y el espacio en disco, e inténtalo otra vez.'); }
      finally { u.off('download-progress', on); }
    },
    install() {
      if (test) app.quit(); // las pruebas no ejecutan instaladores
      else updater?.quitAndInstall();
    },
  };
}
