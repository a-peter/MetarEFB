# xMETAR for the MSFS 2024 EFB

The xMETAR Flow Pro widget as an app for the default tablet (EFB) of Microsoft Flight Simulator 2024. It shows the METAR of an
airport, of the current position or of a nearby airport, with wind, runways, clouds and derived values.
All data comes from the simulator; no internet service is used.

## Requirements

- Node.js 22 or newer
- MSFS 2024 SDK including the samples in `C:\MSFS 2024 SDK` (another path: change it in `tsconfig.json`)

Run `npm install` once.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Type check and write the package to `dist/ape42-efb-xmetar` |
| `npm run dev` | Watch `src/` and push every change into the EFB of the running simulator |
| `npm run check` | Type check only (`dev` does not check types) |
| `npm test` | Check the METAR parser, the runway map and the translations |

## Installation

Copy or link `dist/ape42-efb-xmetar` into the `Community` folder and restart the simulator.

## Live development

`npm run dev` serves the app on `127.0.0.1:8127` and tells the EFB through the Coherent debugger port (19999) to load it.
This also works if the package is not installed. The page is replaced in place and repeats its last request.

- Changes to `src/XMetarApp.tsx` (name, icon, app shell) need a reload of the EFB page or a restart of the simulator.
- Errors and `console.log` output appear in `C:\MSFS 2024 SDK\Tools\CoherentGT Debugger`, page "Electronic Flight Bag".

## Source files

| File | Content |
| --- | --- |
| `src/XMetarApp.tsx` | Registration in the EFB, hot swap |
| `src/XMetarPage.tsx` | User interface |
| `src/diagram.ts` | Canvas: runway map, wind, clouds |
| `src/runways.ts` | Positions of runways and labels on the map |
| `src/metar.ts` | METAR parser and calculations |
| `src/sim.ts` | Airports, METARs and position from the simulator |
| `src/describe.ts` | Plain text for the METAR codes |
| `src/i18n.ts`, `src/locales/` | Languages, see [TRANSLATING.md](TRANSLATING.md) |
| `src/weather.ts` | Detects whether a weather preset is active |
| `src/settings.ts` | Persistent settings |
| `src/style.css` | Styles |
| `tools/` | Build, live update, tests |

METAR parsing is adapted from [metar-parser](https://github.com/fboes/metar-parser), Copyright (c) 2019 Frank Boës (MIT).
