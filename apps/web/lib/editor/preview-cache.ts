import type { AnyLayer } from "@/lib/ca/types";
import type { ProjectPreview } from "./project-preview";

/**
 * Finished previews, kept in this browser so that the Projects page does not fetch and shrink a wallpaper's images on
 * every visit. A stored preview is used only while the project's revision (from the server) is the one it was built
 * from. IndexedDB, because it works over plain http as well. Every failure here just means the preview is built again.
 */

const DATABASE = "caplayground-previews";
const STORE = "previews";
/** Raise when the way a preview is built changes, so that stored ones are rebuilt. */
const FORMAT = 1;
const PLACEHOLDER = "preview-image:";

interface Entry {
  id: string;
  key: string;
  bg: string;
  width?: number;
  height?: number;
  layers: AnyLayer[];
  images: Array<{ type: string; data: ArrayBuffer }>;
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => { db.close(); resolve(request.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

/** The layers with every image address replaced. */
function withSources(layers: AnyLayer[], source: (src: string) => string): AnyLayer[] {
  return layers.map((layer: any) => ({
    ...layer,
    ...(layer.type === "image" && layer.src ? { src: source(layer.src) } : {}),
    ...(layer.children ? { children: withSources(layer.children, source) } : {}),
  }));
}

export async function readPreview(id: string, revision: string): Promise<ProjectPreview | null> {
  try {
    const entry = await withStore<Entry | undefined>("readonly", (store) => store.get(id));
    if (!entry || entry.key !== `${FORMAT}:${revision}`) return null;
    const images = entry.images.map((image) => new Blob([image.data], { type: image.type }));
    const urls = images.map((blob) => URL.createObjectURL(blob));
    const layers = withSources(entry.layers, (src) => (src.startsWith(PLACEHOLDER) ? urls[Number(src.slice(PLACEHOLDER.length))] : src));
    return { bg: entry.bg, width: entry.width, height: entry.height, layers, urls, images, complete: true };
  } catch {
    return null;
  }
}

export async function writePreview(id: string, revision: string, preview: ProjectPreview): Promise<void> {
  try {
    const images = await Promise.all(preview.images.map(async (blob) => ({ type: blob.type, data: await blob.arrayBuffer() })));
    const layers = withSources(preview.layers, (src) => {
      const index = preview.urls.indexOf(src);
      return index < 0 ? src : `${PLACEHOLDER}${index}`;
    });
    // Plain data only: the parser's particle cells are class instances, which a preview does not draw.
    const entry: Entry = { id, key: `${FORMAT}:${revision}`, bg: preview.bg, width: preview.width, height: preview.height, layers: JSON.parse(JSON.stringify(layers)), images };
    await withStore("readwrite", (store) => store.put(entry));
  } catch {
    // Storage full or blocked.
  }
}

/** Drops the previews of projects that no longer exist. */
export async function prunePreviews(existing: Set<string>): Promise<void> {
  try {
    const ids = await withStore<IDBValidKey[]>("readonly", (store) => store.getAllKeys());
    for (const id of ids) {
      if (!existing.has(String(id))) await withStore("readwrite", (store) => store.delete(id));
    }
  } catch {}
}
