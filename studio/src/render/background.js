// Screen-local, behind all world objects. The viewport already clips this
// pass to the camera. Use the same centered cover crop in games and stories.
export function drawBackground(ctx, camera, image) {
  const scale = Math.max(camera.width / image.width, camera.height / image.height);
  const width = image.width * scale, height = image.height * scale;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(image, (camera.width - width) / 2, (camera.height - height) / 2, width, height);
}
