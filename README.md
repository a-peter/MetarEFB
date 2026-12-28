# METAR for the MSFS 2024 EFB

The Metar2 Flow Pro widget as an app for the default tablet (EFB) of Microsoft Flight Simulator 2024. It shows the METAR of an
airport, of the current position or of a nearby airport, with wind, runways, clouds and derived values. A second tab shows the
forecast (TAF), divided into periods with the flight category of each.
A third tab shows the latest flight plan of a [SimBrief](https://www.simbrief.com) user in short form, with buttons for the
weather at departure, destination and alternate. It warns if the planned departure was more than two hours ago.
With a flight plan, the other tabs mark the planned runway on the map and the time of arrival in the TAF of the destination.

All weather data comes from the simulator. The only internet service is SimBrief: the app sends it the user's Pilot ID, and only
if one has been entered on the third tab.

All functions are described in the [manual](docs/MANUAL.md). The package contains it as a PDF.

## Installation

1. Download `ape42-efb-metar-<version>.zip` from the [releases](https://github.com/a-peter/MetarEFB/releases) (not "Source code").
2. Unzip it into the `Community` folder of MSFS 2024, so that `Community\ape42-efb-metar\manifest.json` exists:
   - Steam: `%APPDATA%\Microsoft Flight Simulator 2024\Packages\Community`
   - Microsoft Store: `%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\Packages\Community`
   - If the packages are elsewhere, `InstalledPackagesPath` at the end of `UserCfg.opt` names the folder.
3. Restart the simulator. METAR appears among the apps of the EFB.

To update, delete the old folder first. To remove the app, delete the folder.

## Requirements for development

- Node.js 22 or newer
- The MSFS 2024 SDK is only needed for its debugger, see [Live development](#live-development)

Run `npm install` once.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Type check and write the package to `dist/ape42-efb-metar` |
| `npm run dev` | Watch `src/` and push every change into the EFB of the running simulator |
| `npm run manual` | Convert `docs/MANUAL.md` to a PDF in the package (needs Chrome or Edge) |
| `npm run check` | Type check only (`dev` does not check types) |
| `npm test` | Check the METAR and TAF parsers, the flight plan, the runway map and the translations |

To use a local build, copy or link `dist/ape42-efb-metar` into the `Community` folder and restart the simulator.

## Release

1. Set the version: `npm version 1.2.3 --no-git-tag-version`, then commit and push.
2. Push a tag with the same version: `git tag v1.2.3` and `git push origin v1.2.3`.

GitHub then tests and builds the package and publishes it as a release (`.github/workflows/release.yml`).

## Live development

`npm run dev` serves the app on `127.0.0.1:8127` and tells the EFB through the Coherent debugger port (19999) to load it.
This also works if the package is not installed. The page is replaced in place and repeats its last request.

- Changes to `src/MetarApp.tsx` (name, icon, app shell) need a reload of the EFB page or a restart of the simulator.
- Errors and `console.log` output appear in `C:\MSFS 2024 SDK\Tools\CoherentGT Debugger`, page "Electronic Flight Bag".

## Source files

| File | Content |
| --- | --- |
| `src/MetarApp.tsx` | Registration in the EFB, hot swap |
| `src/MetarPage.tsx` | User interface |
| `src/diagram.ts` | Canvas: runway map, wind, clouds |
| `src/runways.ts` | Positions of runways and labels on the map |
| `src/metar.ts` | METAR parser and calculations |
| `src/taf.ts` | TAF parser |
| `src/sim.ts` | Airports, METARs, TAFs and position from the simulator |
| `src/simbrief.ts` | Flight plan from SimBrief |
| `src/describe.ts` | Plain text for the METAR codes |
| `src/i18n.ts`, `src/locales/` | Languages, see [TRANSLATING.md](TRANSLATING.md) |
| `src/weather.ts` | Detects whether a weather preset is active |
| `src/settings.ts` | Persistent settings |
| `src/style.css` | Styles |
| `docs/` | Manual with its pictures and print layout |
| `tools/` | Build, live update, tests, conversion of the manual |
| `vendor/` | EFB API from the MSFS SDK |

Possible improvements are listed in [IDEAS.md](IDEAS.md).

## SimBrief

This app is not made, endorsed or supported by Navigraph. SimBrief is a registered trademark of Navigraph. The flight plans are
Copyright © SimBrief / Navigraph.

The Pilot ID is stored on this computer only and sent to simbrief.com to load the flight plan. It can be deleted with "Change
Pilot ID".

## License

[MIT](LICENSE.md). METAR parsing is adapted from [metar-parser](https://github.com/fboes/metar-parser), Copyright (c) 2019
Frank Boës, and `vendor/` contains the EFB API by Asobo Studio. Both are published under the same license.
