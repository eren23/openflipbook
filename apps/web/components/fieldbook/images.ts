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

export function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
