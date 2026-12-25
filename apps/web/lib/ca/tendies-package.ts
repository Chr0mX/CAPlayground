/**
 * An imported wallpaper's surroundings, kept so that exporting puts the wallpaper back where it came from.
 *
 * A .tendies is a tree of folders and settings around one .ca package. iOS reads things from that tree that the
 * editor knows nothing about: the package's name (iOS 27 depth needs "<id>.Clownfish_Gyro.ca"), the rendering
 * configuration, the device list in Wallpaper.plist. A template cannot reproduce them, so the tree itself is stored
 * with the project, without the package.
 */

/** Name of the stored tree inside a project's folder. */
export const PACKAGE_FILE = 'tendies-package.zip';
/** Entry in the stored tree that records where the .ca package goes. */
const NOTE = 'caplayground-package.json';

export async function keepPackage(source: Blob, wallpaperDir: string): Promise<Blob> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(source);
  const kept = new JSZip();
  for (const [name, entry] of Object.entries(zip.files)) {
    const path = name.replace(/\\/g, '/');
    // Left out: the package (the project holds it) and what macOS adds to archives.
    if (entry.dir || path.startsWith(wallpaperDir) || /(^|\/)(__MACOSX|\.DS_Store|\._)/.test(path)) continue;
    kept.file(path, await entry.async('uint8array'));
  }
  kept.file(NOTE, JSON.stringify({ wallpaper: wallpaperDir }));
  return kept.generateAsync({ type: 'blob' });
}

/** The .tendies archive again, with `files` (paths relative to the .ca package) as the package. */
export async function fillPackage(kept: ArrayBuffer, files: Array<{ path: string; data: Uint8Array | string }>) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(kept);
  const note = zip.file(NOTE);
  if (!note) throw new Error('The stored wallpaper package is damaged. Import the original .tendies again.');
  const { wallpaper } = JSON.parse(await note.async('string')) as { wallpaper: string };
  zip.remove(NOTE);
  for (const file of files) zip.file(`${wallpaper}${file.path}`, file.data);
  return zip;
}
