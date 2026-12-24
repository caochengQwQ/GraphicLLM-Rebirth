/** PDFium 用 U+FFFE 代替行末断词的连字符，去掉后前后两半自然连成一个词。 */
export const joinHyphenated = (text: string) => text.replaceAll('\uFFFE', '');
