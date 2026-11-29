// Top-level wallpaper layer names: "BACKGROUND" / "FLOATING", and the iPhone Duo per-screen variants
// "BACKGROUND ONE" / "FLOATING ONE" (inner display) and "BACKGROUND TWO" / "FLOATING TWO" (cover screen).
const RE = /^(BACKGROUND|FLOATING)(?: (?:ONE|TWO))?$/;

export function wallpaperRole(name: string | undefined | null): 'BACKGROUND' | 'FLOATING' | null {
  const m = name ? RE.exec(name) : null;
  return m ? (m[1] as 'BACKGROUND' | 'FLOATING') : null;
}

export const isWallpaperRootName = (name: string | undefined | null) => wallpaperRole(name) !== null;
export const isBackgroundRootName = (name: string | undefined | null) => wallpaperRole(name) === 'BACKGROUND';
