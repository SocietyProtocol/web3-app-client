/** One-pixel pictures, for tests. */
export const PICTURES = {
  "image/png":
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNQ6kgDAAHgAREn/XdKAAAAAElFTkSuQmCC",
  "image/jpeg":
    "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCcAEQ//9k=",
  "image/webp": "UklGRjAAAABXRUJQVlA4ICQAAAAwAQCdASoBAAEAAUAmJaAAA3AA/u3Of//5+Z//A//unuAAAAA=",
  "image/gif": "R0lGODlhAQABAIAAAExpcSKIZiH5BAUAAAAALAAAAAABAAEAAAICTAEAOw==",
} as const;

export const dataUri = (type: string, content: Uint8Array | string) =>
  `data:${type};base64,${Buffer.from(content as string).toString("base64")}`;

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>';

/** Content that is not a picture people may upload. */
export const NOT_PICTURES: [name: string, content: Uint8Array | string][] = [
  ["an SVG", SVG],
  ["an SVG after the mark of a GIF", `GIF89a${SVG}`],
  ["a text that goes on like a GIF", `GIF89a       ,${"        "}  text`],
  ["an SVG after the mark of a PNG", Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from(SVG)])],
  ["an SVG after the mark of a JPEG", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(SVG)])],
  ["an SVG after the mark of a WebP", `RIFF    WEBPVP8 ${SVG}`],
  ["HTML", "<!doctype html><p>Hello</p>"],
  ["a BMP", "BM"],
  ["an AVIF", "\0\0\0\x1cftypavif"],
  ["nothing", ""],
];
