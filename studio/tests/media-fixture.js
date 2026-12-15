export const PNG_GREEN = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPo5N6S/uEeAAo3A35TG3N4AAAAAElFTkSuQmCC';
export const PNG_AMBER = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPYoqj2OkILAAkXAmnok/05AAAAAElFTkSuQmCC';

export function wavFixture({ count = 450, rate = 8000, channels = 1, encoding = 1 } = {}) {
  const size = count * channels * 2;
  const bytes = Buffer.alloc(44 + size);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(encoding, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * channels * 2, 28);
  bytes.writeUInt16LE(channels * 2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(size, 40);
  for (let i = 0; i < count * channels; i++) bytes.writeInt16LE(i % 2 ? 16384 : -8192, 44 + i * 2);
  return bytes;
}
