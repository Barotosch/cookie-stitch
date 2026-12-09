# Cookie Stitch 🍪

A cross-stitch companion for iPad and the web. Find the thread you need, park it at a square, and mark stitches as you finish them. Focus mode gives the pattern more room while keeping the stitching tools within reach.

- Pick a colour from the palette or tap a stitch in Move mode.
- Park threads, mark finished stitches and undo mistakes.
- Keep separate projects on the same device and export a full backup when you need it.
- Use the app in English or German. After the app files are available offline, you can continue without a connection.

## Try it

From the repository root, run:

```sh
python3 -m http.server 8765 --directory public
```

Open [localhost:8765](http://localhost:8765), select **My projects → Import backup**, and open [First Cookie](examples/first-cookie.cookie-stitch.json), the included demo with 480 stitches and empty progress. Choose **Continue stitching**. Try highlighting a thread colour, then park one thread or mark a stitch as finished.

Use **My projects → Import PDF** for clean, full-coverage KG-Chart colour charts with numbered axes and a single DMC legend. The app checks coverage and every legend count before installing a new project. Tested examples are [Epic Pokémon Generations I and II, colour editions](https://lordlibidan.com/free-epic-pokemon-generations-cross-stitch-patterns/). The importer also accepts the legacy Artecy export layout verified with [Remember](https://artecy.com.au/rememberArtecy.pdf), including repeated border stitches and blank fabric. The Heaven and Earth Designs (HAED) full-cross-stitch chart-pack layout is verified with Gingerbread Cottage, including its multipage legend and repeated borders. The Fat Quarter Shop stitch-along layout is verified with Haunted Halloween, including blank fabric and backstitch lines. Use the Backstitch tool to check off lines, undo changes and set the strand count for each backstitch colour. Backups include this progress and the strand settings. The 18ct edition of Pulvis from Unconventional X Stitch is supported for the verified original PDF. Its three-cell margins are checked across all 110 chart panels. The importer runs on the device. Scans and annotated exports are outside the supported input. Prepared Cookie Stitch project files still open through **Import backup**.

Open **••• → Skein calculator** from a project to see the DMC shopping list for the whole chart or the stitches still to do. Fabric and strand settings are saved with the project. New projects start at 18 ct. Estimates use [Lord Libidan's published stitch counts per skein](https://lordlibidan.com/how-many-stitches-can-you-get-out-of-a-8m-skein/) and cover cross stitches. For the verified Pulvis 18ct edition, the calculator uses the pattern's metre figures at 18 ct with two strands over one thread. Use **My projects → Import PDF** with the same original to add those figures to a previously installed project.

## Where your work lives

Cookie Stitch stores projects and progress in the browser. It has no account or cross-device sync. Use **Save backup** before clearing browser data or changing devices. On iPad, choose **Save to Files** when the share sheet opens. A full project backup includes the pattern and progress, and can be opened on another device through **My projects → Import backup**. If the project is already on the device, confirm before replacing its saved stitch progress. Exports of the previous local recovery point also contain the pattern.

To remove a project, open **My projects**, select **Delete project** beside its name, and confirm. This removes the local pattern, progress and recovery copy. Exported files are kept. Close any windows running an older app version before deleting a project.

## Work on the app

The app in `public/` runs without a build step. Node 22 or newer runs the tests:

```sh
npm ci
npm test
```

- `public/app.mjs` handles the stitching view and gestures.
- `public/progress.mjs` handles stitch state, undo and backup validation.
- `public/local-project.mjs` and `public/project-store.mjs` handle project files and local storage.
- `public/pdf-import.mjs` handles the supported PDF layouts. The bundled PDF.js 6.5.438 legacy browser files and JBIG2 JavaScript fallback are pinned in the release tool and licensed separately in `public/pdf-engine-LICENSE.txt`.
- `public/i18n.mjs` contains both languages. `public/sw.js` lists the files needed offline.
- `tests/` exercises the app against synthetic projects.

For the optional CB85 geometry regression, download both chart variants from [Charlotte Badger's original post](https://www.patreon.com/CharlottePatternLab/posts/free-cross-mj-173524621). Set `COOKIE_STITCH_CB85_SINGLE_PDF` to the one-page chart and `COOKIE_STITCH_CB85_TILES_PDF` to the tiled chart before running `npm test`. The test compares the two PDF exports. Keep the downloads outside the repository.

Serve only `public/` when hosting the app. A production site needs HTTPS for the offline cache and editing locks. The localhost URL above works for local testing.

## How Cookie Stitch was made

OpenAI Codex generated the implementation under the maintainer's direction. The maintainer made product decisions and tested the app in use. Codex is a development tool and the app runs without it.

## License

The code, documentation and [First Cookie demo](examples/first-cookie.cookie-stitch.json) are offered under the [MIT License](LICENSE) to the extent the project's contributors hold rights in them. Keep the license and its copyright notice when redistributing these files, including when sharing a release ZIP.

Use your own app name and logo when distributing a fork. See [branding](BRANDING.md) for the scope of the license and how to credit the original. The test dependency `fake-indexeddb` is distributed separately under its own Apache-2.0 license.
