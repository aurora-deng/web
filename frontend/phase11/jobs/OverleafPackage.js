const crcTable = Uint32Array.from({length:256}, (_, value) => {
  for (let bit = 0; bit < 8; ++bit) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 255];
  return checksum ^ 0xffffffff;
}

export function makeStoredZip(files) {
  const encoder = new TextEncoder();
  const names = new Set();
  let directoryOffset = 0, directorySize = 0;
  const entries = files.map(({name, data}) => {
    if (!/^[\w.-]{1,80}$/.test(name) || name.startsWith('.') || names.has(name) || !(data instanceof Uint8Array))
      throw Error('无效的 ZIP 文件条目。');
    names.add(name);
    const bytes = encoder.encode(name);
    const offset = directoryOffset;
    directoryOffset += 30 + bytes.length + data.length;
    directorySize += 46 + bytes.length;
    return {name:bytes, data, offset, checksum:crc32(data)};
  });
  const end = directoryOffset + directorySize;
  if (!entries.length || entries.length > 65535 || end + 22 > 64 * 1024 * 1024) throw Error('ZIP 文件超出导出限制。');
  const result = new Uint8Array(end + 22);
  const view = new DataView(result.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, true);
  const u32 = (offset, value) => view.setUint32(offset, value, true);
  let directory = directoryOffset;

  for (const {name, data, offset, checksum} of entries) {
    u32(offset, 0x04034b50);
    u16(offset + 4, 20);
    u16(offset + 12, 0x21); // DOS date, 1980-01-01
    u32(offset + 14, checksum);
    u32(offset + 18, data.length);
    u32(offset + 22, data.length);
    u16(offset + 26, name.length);
    result.set(name, offset + 30);
    result.set(data, offset + 30 + name.length);

    u32(directory, 0x02014b50);
    u16(directory + 4, 20);
    u16(directory + 6, 20);
    u16(directory + 14, 0x21);
    u32(directory + 16, checksum);
    u32(directory + 20, data.length);
    u32(directory + 24, data.length);
    u16(directory + 28, name.length);
    u32(directory + 42, offset);
    result.set(name, directory + 46);
    directory += 46 + name.length;
  }

  u32(end, 0x06054b50);
  u16(end + 8, entries.length);
  u16(end + 10, entries.length);
  u32(end + 12, directorySize);
  u32(end + 16, directoryOffset);
  return result;
}

export function makeOverleafPackage(latex) {
  return makeStoredZip([{name:'main.tex', data:new TextEncoder().encode(latex)}]);
}
