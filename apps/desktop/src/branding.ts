import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Identifies the program to Windows, so the taskbar groups its windows and pinned shortcuts under one icon. */
export const APP_USER_MODEL_ID = 'org.sequencestudio.app';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The folder with the official icon files. A packaged program carries them in `resources/app/branding`; a development
 * build reads the same files from `assets/branding` of the repository. Null when neither exists.
 */
export function brandingDir(from: string = here): string | null {
  for (const c of [join(from, '..', '..', 'branding'), join(from, '..', '..', '..', '..', 'assets', 'branding')]) {
    if (existsSync(join(c, 'sequence-studio-icon.png'))) return c;
  }
  return null;
}

/** Windows takes the multi-resolution .ico (the system picks the size that fits the title bar, taskbar or Alt+Tab); other systems take the PNG. */
export function windowIconPath(platform: NodeJS.Platform = process.platform, dir: string | null = brandingDir()): string | undefined {
  if (!dir) return undefined;
  const file = join(dir, platform === 'win32' ? 'sequence-studio-icon.ico' : 'sequence-studio-icon.png');
  return existsSync(file) ? file : undefined;
}
