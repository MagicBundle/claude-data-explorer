# Contributing

Thanks for looking. This is a small project with one job: make a Claude data export readable and
searchable on your own computer. Contributions that keep it small and local are welcome.

## Reporting an export that does not import

The export format is undocumented and changes, so this is the most valuable kind of report.
**Please never attach your export or paste conversation content.** Describe the structure instead:

- which file it is (for example `conversations.json`, or a path inside one of the zips);
- the field names and their types around the part that fails;
- the `type` value of any content block the app shows as raw JSON;
- the error message the importer printed.

If you can reproduce the problem with invented data, a small JSON snippet is ideal: the tests in
`test/import.test.ts` show the shapes the importer expects.

## Working on the code

```bash
npm install
npm run demo        # the app on fictional data, at http://localhost:4478
npm test            # importer, search and demo-data tests
npm run typecheck
```

For interface work with live reload, run `PORT=4477 npm run demo:serve` in one terminal and
`npm run dev` in another, then open the address Vite prints.

## Ground rules

- **No network.** The app must not make requests to anything but itself. That includes fonts,
  analytics, update checks and remote images.
- **Nothing is thrown away.** Messages are stored exactly as exported; anything derived is rebuilt
  from them. New block types should render from the raw message.
- **Tests use invented data only.** Never commit real export content, even a fragment.
- **Few dependencies.** A new runtime dependency needs a good reason.

By contributing you agree that your work is released under the project's MIT licence.
