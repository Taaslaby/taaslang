export function paintMediaPicture(canvas, image) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!image) return;
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
  const w = image.width * scale, h = image.height * scale;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
}

/** Real elapsed time, not one frame per browser paint. No change to a project. */
export function animateMedia(canvas, frames, loop, picture, done = () => {}) {
  const end = [];
  let duration = 0, handle = 0, start, previous = -1;
  for (const frame of frames) {
    duration += frame.ms;
    end.push(duration);
  }
  function draw(index) {
    if (previous === index) return;
    previous = index;
    canvas.dataset.animationFrame = String(index);
    paintMediaPicture(canvas, picture(frames[index]?.asset));
  }
  function tick(now) {
    start ??= now;
    const elapsed = now - start;
    if (!loop && elapsed >= duration) {
      draw(frames.length - 1);
      handle = 0;
      done();
      return;
    }
    const at = elapsed % duration;
    draw(end.findIndex(time => time > at));
    handle = requestAnimationFrame(tick);
  }
  if (duration > 0) { draw(0); handle = requestAnimationFrame(tick); }
  return () => { if (handle) cancelAnimationFrame(handle); };
}
