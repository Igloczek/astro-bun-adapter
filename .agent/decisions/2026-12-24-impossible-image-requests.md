# An image request that can never succeed answers 400 and is logged once per file and cause

**Decision:** when the image service fails, `src/image-failure.ts` looks for a known cause. A conversion or an option that the service can't do answers `400` with `no-store`. A damaged image, or one with more pixels than the service accepts, stays a `500`, because the site's own file is at fault. All of these are logged once for each file and cause. Any other error stays a `500` that is logged every time.

**Why:** a visitor could fill the log and raise server errors with a request for a real image, such as an SVG in another format.

- **The cause comes from the text of the error:** the services use the same name, or none, for errors with different causes. An unknown text counts as a fault of the server, so a changed text can only bring back the old answer, never hide a fault.
- **An option is only blamed when the request has it.** The same text can come from a wrong value in the site's config. For the quality, the rejected value must also be the requested one.
- **Only a negative width or height is refused before the service**, for local and remote images. No image service can make an image with a negative size. Nothing else is checked first: a custom service may accept other values, and some odd values work.
- **Two known service warnings**, that a file can't be optimized or isn't an SVG, are logged once for each file, whatever reason they give. Other warnings pass through.
- **What the log has said is remembered only by file, or type of file, and a cause that is fixed in our code.** Text from a request or a service can vary without end, and remembering it would let a visitor fill the memory.

**Not covered:** remote images, whose failed downloads are logged every time anyway, and errors that a custom service words in its own way.
