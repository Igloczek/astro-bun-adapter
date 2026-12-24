/** Files with such a name are images, so one that can't be read is damaged. */
export const IMAGE_NAME =
  /\.(?:a?png|avif|bmp|cur|dds|gif|hei[cf]|ico|icns|jfif|jp2|jpe?g|jxl|ktx2?|p[bgnp]m|psd|svgz?|tga|tiff?|webp)$/i;
/** No image fits its signature and dimensions into fewer bytes. */
export const TOO_SHORT = 8;

export interface Source {
  name: string;
  size: number;
  /** Whether the service is one that this adapter knows. */
  isServiceKnown: boolean;
}

/** An image request that can't succeed, however often it is repeated. */
export interface Failure {
  status: 400 | 404 | 500;
  /** What the log says about the file, once for each file and cause. */
  cause: string;
  level: "error" | "warn";
}

const DAMAGED: Failure = {
  status: 500,
  cause:
    "is not an image that the image service can read. Check whether the file is damaged or empty.",
  level: "error",
};
export const NOT_AN_IMAGE: Failure = {
  status: 404,
  cause:
    "was requested as an image, but it isn't one that the image service can read. If it should be an image, check whether the file is damaged.",
  level: "warn",
};
const SVG_CONVERSION: Failure = {
  status: 400,
  cause:
    'is an SVG that was requested in another format, which `image.dangerouslyProcessSVG` doesn\'t allow. If a page of your site does this, set `format="svg"` for the image there, or turn that option on if you trust the file.',
  level: "warn",
};
const TOO_MANY_PIXELS: Failure = {
  status: 500,
  cause:
    "has more pixels than the image service accepts. Make the image smaller, or raise `limitInputPixels` in the options of the service.",
  level: "error",
};

/** The query parameter of each option. */
const PARAMETERS = {
  width: "w",
  height: "h",
  quality: "q",
  format: "f",
  fit: "fit",
  position: "position",
  background: "background",
};
type Option = keyof typeof PARAMETERS;

/** What the image services say about an option they can't use. */
const REJECTIONS: [RegExp, Option | undefined][] = [
  [
    /^Expected .+? for (width|height|quality|format|fit|position) but received /,
    undefined,
  ],
  // An output format without the settings, or the library, that it needs.
  [/^Expected Object for options but received undefined/, "format"],
  [/^Expected one of: .+ for compression but received undefined /, "format"],
  [/^JP2 output requires /, "format"],
  [/^The @napi-rs\/image service cannot output /, "format"],
  [/^Unable to parse color from string: /, "background"],
  [/^"[^]*" is not a valid background color for /, "background"],
];

function findRejectedOption(message: string) {
  for (const [pattern, option] of REJECTIONS) {
    const match = pattern.exec(message);
    if (match) return option ?? (match[1] as Option);
  }
  return undefined;
}

function rejectedOption(
  message: string,
  query: URLSearchParams,
): Failure | undefined {
  const option = findRejectedOption(message);
  const value = option && query.get(PARAMETERS[option]);
  // Otherwise the value comes from the site's config.
  if (typeof value !== "string") return undefined;
  if (option === "quality") {
    // A preset is looked up by name, which also finds what every object has.
    const isInherited = value in {};
    const isRequested =
      message.includes(` received ${Number.parseInt(value)} `) ||
      (isInherited && / of type (?:function|object)$/.test(message));
    if (!isRequested) return undefined;
  }
  return {
    status: 400,
    cause: `was requested with a ${option} that the image service can't use: ${JSON.stringify(value.slice(0, 50))}. If a page of your site does this, correct the ${option} there.`,
    level: "warn",
  };
}

/**
 * Tells from the error why a request can never succeed. Returns `undefined`
 * for any error with another or an unknown cause, such as a crash, a disk
 * error or a missing dependency.
 */
export function explainFailure(
  error: unknown,
  { name, size, isServiceKnown }: Source,
  query: URLSearchParams,
): Failure | undefined {
  if (!(error instanceof Error)) return undefined;
  const { message } = error;
  if (error.name === "NoImageMetadata")
    return IMAGE_NAME.test(name) ? DAMAGED : NOT_AN_IMAGE;
  if (error instanceof TypeError && message === "Invalid PNG") return DAMAGED;
  // Looking for a signature can run past the end of a very short file.
  if (error instanceof RangeError && size < TOO_SHORT && isServiceKnown)
    return DAMAGED;
  if (message.startsWith("SVG image processing is disabled, "))
    return SVG_CONVERSION;
  const rejected = rejectedOption(message, query);
  if (rejected) return rejected;
  if (/^"[^]*" \(\d+x\d+\) exceeds the limit of /.test(message))
    return TOO_MANY_PIXELS;
  return undefined;
}
