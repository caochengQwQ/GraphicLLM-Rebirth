import { expect, it } from 'vitest';
import { decodeText } from '../../src/services/textFile';

const bytes = (...parts: (string | number[])[]) => {
  const data = parts.flatMap((part) =>
    typeof part === 'string' ? [...new TextEncoder().encode(part)] : part,
  );
  return new Uint8Array(data).buffer;
};

it('读取 UTF-8、UTF-16 和 GBK 文本', () => {
  expect(decodeText(bytes('笔记 note'))).toBe('笔记 note');
  expect(decodeText(bytes([0xef, 0xbb, 0xbf], '笔记'))).toBe('笔记');
  expect(decodeText(bytes([0xff, 0xfe, 0x14, 0x7b]))).toBe('笔');
  expect(decodeText(bytes([0xfe, 0xff, 0x7b, 0x14]))).toBe('笔');
  expect(decodeText(bytes([0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xca, 0xbc, 0xc7]))).toBe('中文笔记');
  expect(decodeText(bytes())).toBe('');
});

it('只坏了一个字节的 UTF-8 文件不会按 GBK 读成乱码', () => {
  expect(decodeText(bytes('这份笔记大部分内容完好', [0xff], '，继续'))).toBe(
    '这份笔记大部分内容完好\uFFFD，继续',
  );
});

it('认不出编码时说明原因', () => {
  expect(() => decodeText(bytes([0x81, 0xff, 0x00, 0x82]))).toThrow('无法识别这个文件的文字编码');
});
