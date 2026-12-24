# A file that is not an image answers 404, decided by how the image service fails

**Decision:** `/_image` answers `404` with `Cache-Control: no-store` when the image service can't recognise a local file as an image and its name has no image extension. The log names each such file once. `webmanifest` and `css` joined the list of code and data files that are refused without being read.

**Why:** these requests answered `500` and logged an error every time, although nothing on the server was wrong.

- **Not a longer list of extensions alone:** a client folder can hold any file, also one without an extension.
- **Not a list of allowed extensions:** an image must work whatever its file name is.
- **Not our own check of the content before the service:** a custom service may read formats that we don't know.
- **`css` is on the list** because a stylesheet with an inline SVG is recognised as an SVG and was returned as one.

**What counts as "not an image":** the error `NoImageMetadata`. A file under 8 bytes is refused before the service gets it, because no image is that short and a service can fail on it with an error that looks like a crash. Every other failure stays a `500`: a crash, a missing dependency, a disk error.

**Keep in mind:** a damaged file with an image extension still answers `500`. One without such an extension answers `404` when the service no longer recognises it as an image, and the log line is how the owner finds it. When its start is still recognised, it can also answer `500`. With a service that accepts every file, only the list and the 8 bytes apply. A custom service that reports an unknown file with an error of its own still causes a `500`.
