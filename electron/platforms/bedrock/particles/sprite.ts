import { PNG } from 'pngjs';

export function particleSprite() {
  const image = new PNG({ width: 16, height: 16 });
  image.data.fill(255);
  return PNG.sync.write(image);
}
