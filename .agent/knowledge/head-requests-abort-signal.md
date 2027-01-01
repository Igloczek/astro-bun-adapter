# HEAD requests abort `request.signal` through an internal Astro hook

When an endpoint has `GET` but no `HEAD`, Astro runs `GET` for a `HEAD` request and drops the body.
Since 7.5.4 (withastro/astro#19192) it cancels that body, and first calls the function under
`Symbol.for("astro.abortRequest")` on the request given to `app.render()`, if there is one.
`@astrojs/node` gets the hook from Astro's `createRequest`; this adapter sets it itself in
`withAbortHook` (`src/serve-app.ts`).

- **Why it is worth an internal API:** measured on Astro 7.5.5 without the hook, a server-sent
  events endpoint that clears its timer only on `request.signal` kept the timer after a `HEAD`. Its
  next `enqueue()` threw `Controller is already closed` in the timer, and one `HEAD` ended the whole
  process. Subscriptions cleaned up the same way stayed open for good.
- **Only `HEAD` pays:** Bun owns the signal of its own request, so the request is rebuilt with
  `AbortSignal.any()` of Bun's signal and ours. Other methods keep Bun's request. On a trusted host
  a `HEAD` therefore no longer carries what Bun attaches to its own object, such as
  `request.params` from `Bun.serve({ routes })`; an untrusted host already lost it for every method.
- **Aborting after `app.render()` instead is not enough:** Astro closes the stream first, so
  middleware that works on after `next()` leaves time for the timer to throw.
- **It is set last:** `new Request(request)` drops symbols, so nothing may rebuild the request after it.
- **Every supported Astro works without the hook since the floor is 7.5.7.** From 7.5.6
  (withastro/astro#19200) Astro gives a `HEAD` request without the hook a signal it can abort itself,
  and with the hook it uses ours. Measured on 2027-01-01 with the built fixture: without the hook one
  `HEAD` ended the process on 7.5.5 and did nothing on 7.5.8, also through a `next()` rewrite. So
  `assertEndpointsStop` in `scripts/integration.ts` passes without the hook in every job, and only
  `test/unit/head-abort.test.ts` guards it. The hook is harmless and is what `@astrojs/node` does, so
  the 7.5.7 raise kept it; `withAbortHook` can go in a change of its own.
- **`astro dev` crashed the same way on 7.5.4 and 7.5.5**, fixed by the same Astro change.
