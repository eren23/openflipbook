import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { boxIoU, extractGreyPaddedWindow, frameMeanAbsDiff, GREY } from './image-led-v2-sheets.mjs';

test('extractGreyPaddedWindow keeps out-of-frame pixels neutral grey and removes alpha', async () => {
  const red = await sharp({
    create: { width: 100, height: 100, channels: 3, background: { r: 220, g: 30, b: 30 } },
  }).png().toBuffer();
  const win = await extractGreyPaddedWindow(red, [0, 0, 50, 50], { pad: 0.2 });
  const raw = await sharp(win).raw().toBuffer({ resolveWithObject: true });
  assert.equal(raw.info.channels, 3);
  assert.equal(raw.data[0], GREY);
  assert.equal(raw.data[1], GREY);
  assert.equal(raw.data[2], GREY);
  const centerIdx = (Math.floor(raw.info.height / 2) * raw.info.width + Math.floor(raw.info.width / 2)) * 3;
  assert.equal(raw.data[centerIdx], 220);
});

test('frameMeanAbsDiff separates identical vs brightness-shifted frames and boxIoU computes overlap', async () => {
  const dark = await sharp({
    create: { width: 128, height: 72, channels: 3, background: { r: 20, g: 20, b: 20 } },
  }).png().toBuffer();
  const bright = await sharp({
    create: { width: 128, height: 72, channels: 3, background: { r: 180, g: 180, b: 180 } },
  }).png().toBuffer();
  assert.equal(await frameMeanAbsDiff(dark, dark), 0);
  assert.ok((await frameMeanAbsDiff(dark, bright)) > 100);
  assert.equal(boxIoU([0, 0, 10, 10], [0, 0, 10, 10]), 1);
  assert.equal(boxIoU([0, 0, 10, 10], [20, 20, 30, 30]), 0);
});
