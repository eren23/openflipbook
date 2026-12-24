export function canvas(width: number, height: number) {
  const surface = document.createElement("canvas");
  surface.width = width;
  surface.height = height;
  const ctx = surface.getContext("2d");
  if (!ctx) throw new Error("Enable canvas in your browser.");
  return ctx;
}

export function widePanorama(width: number, height: number) {
  return width > 4096 && width <= 8192 && width === 2 * height;
}

export async function decode(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  if (widePanorama(image.width, image.height)) return image;
  if (image.width < 16 || image.height < 16 || image.width * image.height > 32_000_000)
    throw new Error("Use an image with at least 16 pixels per side and up to 32 megapixels.");
  return image;
}

export function asData(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Cannot open this file."));
    reader.readAsDataURL(file);
  });
}

export async function importArt(file: Blob) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12 * 1024 * 1024)
    throw new Error("Choose a PNG, JPEG or WebP up to 12 MiB.");
  const source = await asData(file);
  const image = await decode(source);
  if (Math.max(image.width, image.height) > 4096 && !widePanorama(image.width, image.height))
    throw new Error("Use up to 4096 pixels per side. For a 2:1 panorama, use up to 8192 × 4096.");
  return source;
}

export function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function cropImage(src: string, rect: { x: number; y: number; w: number; h: number }) {
  const image = await decode(src);
  const w = Math.max(16, Math.round(image.width * rect.w));
  const h = Math.max(16, Math.round(image.height * rect.h));
  const ctx = canvas(w, h);
  const x = Math.min(image.width - w, Math.round(image.width * rect.x));
  const y = Math.min(image.height - h, Math.round(image.height * rect.y));
  ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
  return ctx.canvas.toDataURL();
}
