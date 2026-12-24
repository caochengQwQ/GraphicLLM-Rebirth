const unreadable = '无法识别这个文件的文字编码，请另存为 UTF-8 后再导入。';

/** 中文 Windows 上的旧文本多为 GBK。先按 UTF-8 严格解码，不符合时再按 GB18030（GBK 的超集）读取。 */
export function decodeText(data: ArrayBuffer): string {
  const [a, b] = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  const decode = (encoding: string, fatal = true) => {
    try {
      return new TextDecoder(encoding, { fatal }).decode(data);
    } catch {
      return undefined;
    }
  };
  const utf16 = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : undefined;
  let text = utf16 ? decode(utf16) : decode('utf-8');
  if (text === undefined && !utf16) {
    // 大体是 UTF-8、只坏了几个字节的文件，按 GB18030 读反而会全部变成乱码。
    const loose = decode('utf-8', false) ?? '';
    const damaged = loose.split('\uFFFD').length - 1;
    const intact = loose.match(/[^\x00-\x7F\uFFFD]/g)?.length ?? 0;
    text = intact > damaged * 4 ? loose : decode('gb18030');
  }
  if (text === undefined || text.includes('\0')) throw new Error(unreadable);
  return text;
}
