/**
 * A picked image as the app's profile picture: centre-cropped to a square, at most 512 px, JPEG (a data: URL). Moodle
 * and Odoo both keep it as a JPEG, and a 512 px JPEG keeps the upload small. Throws when the browser cannot read it.
 */
export async function squareJpeg(file: File, size = 512): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(size, side);
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  img.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}
