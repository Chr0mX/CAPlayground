import type { AnyLayer, ImageLayer } from "@/lib/ca/types";
import { getFile } from "@/lib/storage";

/**
 * What a project card on the Projects page draws. Wallpapers hold tens of megabytes of decoded images, which is more
 * than a phone browser keeps for several cards at once, so only the images a card shows are read, each shrunk to the
 * size it is drawn at.
 */

/** Longest side of the whole canvas in a preview, in pixels: enough for a card on a 3x phone screen. */
const PREVIEW_PIXELS = 640;
const CA_FOLDERS = ["Floating", "Background", "Wallpaper"] as const;
type CaFolder = (typeof CA_FOLDERS)[number];

export interface ProjectPreview {
  bg: string;
  width?: number;
  height?: number;
  layers: AnyLayer[];
  /** Object URLs the layers point at; revoke them when the preview is no longer shown. */
  urls: string[];
  /** The shrunk images behind those URLs, in the same order. */
  images: Blob[];
  /** False when something could not be read, so this is not worth keeping. */
  complete: boolean;
}

export async function loadProjectPreview(project: { id: string; name: string; width?: number; height?: number }): Promise<ProjectPreview> {
  const folder = `${project.name}.ca`;
  const [floating, background, wallpaper] = await Promise.all(
    CA_FOLDERS.map(async (ca) => {
      const file = await getFile(project.id, `${folder}/${ca}.ca/main.caml`);
      return file && file.type === "text" && typeof file.data === "string" ? { ca, caml: file.data } : null;
    }),
  );
  const main = floating || background || wallpaper;
  const out: ProjectPreview = { bg: "#e5e7eb", width: project.width, height: project.height, layers: [], urls: [], images: [], complete: !!main };
  if (!main) return out;

  const { parseCAML } = await import("@/lib/ca/caml");
  // Which folder each layer came from, to look for its image there first.
  const origin = new Map<AnyLayer, CaFolder>();
  const read = (source: NonNullable<typeof main>, isMain: boolean): AnyLayer[] => {
    try {
      const root = parseCAML(source.caml) as any;
      if (!root) return [];
      if (isMain) {
        out.width = Math.round(root.size?.w || out.width || 390);
        out.height = Math.round(root.size?.h || out.height || 844);
      }
      if (typeof root.backgroundColor === "string") out.bg = root.backgroundColor;
      const layers: AnyLayer[] = root.children?.length ? root.children : [root];
      return visible(layers, source.ca, origin);
    } catch {
      out.complete = false;
      return [];
    }
  };
  out.layers = read(main, true);
  if (background && background !== main) out.layers = [...read(background, false), ...out.layers];

  // The largest size each image is drawn at, at preview scale.
  const scale = Math.min(1, PREVIEW_PIXELS / Math.max(out.width || 390, out.height || 844));
  const wanted = new Map<string, { name: string; ca: CaFolder; w: number; h: number; layers: ImageLayer[] }>();
  const collect = (layers: AnyLayer[]) => {
    for (const layer of layers) {
      if (layer.children?.length) collect(layer.children);
      if (layer.type !== "image") continue;
      const name = (layer.src || "").split("/").pop() || "";
      const ca = origin.get(layer);
      if (!name || !ca) continue;
      const entry = wanted.get(`${ca}/${name}`) ?? { name, ca, w: 1, h: 1, layers: [] };
      entry.w = Math.max(entry.w, Math.ceil((layer.size?.w || 1) * scale));
      entry.h = Math.max(entry.h, Math.ceil((layer.size?.h || 1) * scale));
      entry.layers.push(layer);
      wanted.set(`${ca}/${name}`, entry);
    }
  };
  collect(out.layers);

  // One after another: each image is decoded at full size once while it is shrunk.
  for (const { name, ca, w, h, layers } of wanted.values()) {
    for (const where of [ca, ...CA_FOLDERS.filter((other) => other !== ca)]) {
      const file = await getFile(project.id, `${folder}/${where}.ca/assets/${name}`);
      if (!file || typeof file.data === "string") continue;
      const image = await shrunk(file.data as ArrayBuffer, name, w, h);
      const url = URL.createObjectURL(image);
      out.images.push(image);
      out.urls.push(url);
      for (const layer of layers) layer.src = url;
      break;
    }
  }
  return out;
}

/** Copies of the layers that can be seen: a hidden or fully transparent layer hides everything inside it. */
function visible(layers: AnyLayer[], ca: CaFolder, origin: Map<AnyLayer, CaFolder>): AnyLayer[] {
  return layers
    .filter((layer: any) => layer.visible !== false && layer.opacity !== 0)
    .map((layer) => {
      const copy = { ...layer, ...(layer.children ? { children: visible(layer.children, ca, origin) } : {}) } as AnyLayer;
      origin.set(copy, ca);
      return copy;
    });
}

/** The image at no more than roughly the given size; the original if it cannot be redrawn. */
async function shrunk(data: ArrayBuffer, name: string, width: number, height: number): Promise<Blob> {
  const original = new Blob([data], { type: /\.svg$/i.test(name) ? "image/svg+xml" : "" });
  try {
    const bitmap = await createImageBitmap(original);
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    if (scale >= 1) {
      bitmap.close();
      return original;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    canvas.width = canvas.height = 0; // gives the pixel memory back at once on iOS
    return blob ?? original;
  } catch {
    return original;
  }
}
