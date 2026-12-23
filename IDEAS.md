# Ideas

Possible next steps, none of them started. The Flow widget [xMetar](https://github.com/a-peter/xMetar) and the EFB app
[xMetarEFB](https://github.com/a-peter/xMetarEFB) share most functions, so both files list the same ideas for both.

## New functions

1. **Headwind and crosswind for each runway**, also for gusts, in a small table. Mark the best direction on the map, not only
   by colour. METAR winds and the headings of the runways must both be true, not magnetic.
2. **Age of the METAR**, for example "95 minutes ago", with a warning if the report is outdated.
3. **Automatic update** of the displayed airport every few minutes.
4. **Runway data as text**: length and surface in the table. This also helps if the surface colours are hard to tell apart.

## This app

- Register again with the simulator if it stops answering the question for the weather preset, as `askForWeather()` in the
  Flow widget does.
- Test the released package without `npm run dev`: install the ZIP file and restart the simulator.
- Let native speakers review the translations.
- Add screenshots to the README.
