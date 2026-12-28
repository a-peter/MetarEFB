# METAR for the MSFS 2024 EFB

METAR is an app for the default tablet (EFB) of Microsoft Flight Simulator 2024. It shows the weather of any airport in the simulator: the current report (METAR) as a picture and in plain text, the forecast (TAF), and your latest SimBrief flight plan.

**For simulator use only, not for real-world flight planning.**

## Contents

- [Installation](#installation)
- [First steps](#first-steps)
- [Nearby airports](#nearby-airports)
- [METAR and TAF](#metar-and-taf)
- [METAR tab](#metar-tab)
- [Reading the picture](#reading-the-picture)
- [TAF tab](#taf-tab)
- [SimBrief tab](#simbrief-tab)
- [Units and language](#units-and-language)
- [Good to know](#good-to-know)
- [Help and license](#help-and-license)

## Installation

1. If you have an older version, delete its folder from your Community folder. Up to version 1.0.1, the folder had a different name, so it is not replaced automatically.
2. Unzip the download into the Community folder of MSFS 2024, so that you get `Community\ape42-efb-metar\manifest.json`:
   - Steam: `%APPDATA%\Microsoft Flight Simulator 2024\Packages\Community`
   - Microsoft Store: `%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\Packages\Community`
3. Restart the simulator.

If you chose another place for the packages, the line `InstalledPackagesPath` at the end of `UserCfg.opt` names it.

## First steps

1. Open the tablet in the simulator and select the METAR app.
2. Type the ICAO code of an airport into the field at the top, for example `EDDH`.
3. Press Enter or click on **Search**.

The buttons next to the field:

| Button | Function |
| --- | --- |
| Search | Weather of the airport with this ICAO code |
| Position | Weather at your current position |
| Nearby | List or map of the 10 nearest airports |
| Refresh | Gets the latest weather. In the SimBrief tab, this updates the flight categories, but it does not replace a loaded flight plan. |

The app works in portrait and landscape format.

## Nearby airports

The list shows distance, direction and longest runway of the 10 nearest airports. Click on an airport to see its weather.

![Nearby airports](images/nearby.png)

Two buttons above the list filter it. Each click selects the next setting:

- The left button filters by surface: all surfaces, paved or unpaved. Water runways only appear with all surfaces.
- The middle button filters by length: all runways, 1000, 2000, 3000 or 5000 ft.

An airport appears if it has at least one runway that matches both filters. The list then shows the longest matching runway. The filters also apply to the map.

### Map

**Show map** shows the same airports on a map, **Show list** leads back. The app remembers your choice.

![Map of the nearby airports](images/map.png)

- North is up. Your aircraft is in the middle, and the map follows it.
- The scale is chosen so that the 10 nearest airports are visible. Click on **Nearby** to search again from your new position.
- Turn the mouse wheel to zoom, and drag the map to move it. The map then also shows other airports in the visible area. If there are many, the ones with the longest runways come first, the others appear when you zoom in.
- The button with the crosshairs leads back to your aircraft. It appears after zooming or moving.
- The button with the layers changes the background of the map with each click. The app remembers your choice.
  - **Terrain**: the colours show the elevation, from green through brown to light grey. Water is dark blue.
  - **Satellite**: aerial pictures, helpful for recognising an airfield from the air.
  - **Plain**: land in grey and water in dark blue, so the labels stand out best.
- The symbols show the best kind of runway that matches the filters: paved, unpaved or water.
- The bar at the bottom left always has the same width. The number above it is the distance it stands for.
- The label shows the flight category if the airport has a METAR of its own.
- Click on an airport to see its weather.

## METAR and TAF

The two reports answer different questions: the METAR tells you how the weather **is**, the TAF how it **will be**.

| | METAR | TAF |
| --- | --- | --- |
| Stands for | Meteorological Aerodrome Report | Terminal Aerodrome Forecast |
| Content | Weather observed at the airport at one moment | Expected weather at the airport and how it will develop |
| Made by | Usually measured by instruments. The word `AUTO` marks a report without any human check; others are checked or completed by an observer. | Usually written by a meteorologist, based on weather models and observations |
| Issued | Every 30 or 60 minutes, and in between if the weather changes a lot (then often called SPECI) | Usually every 3 to 6 hours, for the next 9 to 30 hours |
| Use it for | Takeoff now, or landing soon | Planning a flight, above all the weather at the time of arrival |

Some METARs end with a short forecast for the next two hours, the trend, for example `NOSIG` (no significant change) or `TEMPO` (temporary changes).

Many small airports have neither of them, and there are more airports with a METAR than with a TAF.

## METAR tab

![Weather of an airport in the METAR tab](images/metar.png)

From top to bottom, you see the original METAR, the map of the runways with the wind, the clouds, and a table. The table contains the values of the report and some calculated ones, such as humidity and density altitude. If the airport is part of your flight plan, the planned runway is there, too.

### Explanation of the METAR

Click on the METAR to see an explanation of its codes, including the trend and the remarks of US reports:

![Explanation of a METAR](images/explained.png)

If the airport has no METAR of its own, the app uses the nearest station and tells you which one.

### Radio frequencies

Below the table are the radio frequencies of the airport. Click on the heading to open or close this section.

![Radio frequencies](images/frequencies.png)

## Reading the picture

### Runway map

The map shows all runways of the airport with their real position, direction and length. North is up. The colour of a runway stands for its surface, for example dark grey for asphalt, light grey for concrete and green for grass. A heliport without runways has a circle with an "H".

The arrow shows where the wind blows to, with its speed in knots below it. "G" stands for gusts. If the METAR reports a variable direction, a sector shows its range; "VRB" means that there is no main direction. The colour of the arrow depends on the wind speed, including gusts:

| Wind speed | Colour |
| --- | --- |
| up to 10 kt | Green |
| 11 to 20 kt | Yellow |
| 21 to 30 kt | Orange |
| more than 30 kt | Red |

With a [flight plan](#simbrief-tab), the planned runway has a white frame, and its designation is in a white box.

### Clouds

The diagram shows the reported clouds up to 5000 ft above the airfield. The width of the clouds matches the reported amount:

| Code | Meaning |
| --- | --- |
| FEW | Few clouds, 1 to 2 eighths of the sky |
| SCT | Scattered clouds, 3 to 4 eighths |
| BKN | Broken clouds, 5 to 7 eighths |
| OVC | Overcast, 8 eighths |
| VV | Sky not visible, for example in fog. A dashed red line shows the vertical visibility. |
| TCU | Towering cumulus |
| CB | Cumulonimbus (thundercloud) |

A question mark means that the METAR does not contain the height of the cloud. Tops of clouds are never reported, so the height of a drawn cloud has no meaning.

### Flight category and colour state

Two labels sum up the weather. Both depend on the visibility and the ceiling, which is the lowest broken or overcast layer or the vertical visibility.

| Flight category | Ceiling | | Visibility |
| --- | --- | --- | --- |
| VFR | above 3000 ft | and | more than 5 SM (8 km) |
| MVFR | 1000 to 3000 ft | or | 3 to 5 SM (4.8 to 8 km) |
| IFR | 500 to below 1000 ft | or | 1 to below 3 SM (1.6 to 4.8 km) |
| LIFR | below 500 ft | or | below 1 SM (1.6 km) |

The second label is the military colour state. Both values must be reached:

| Colour state | Ceiling at least | Visibility at least |
| --- | --- | --- |
| BLU+ | 20000 ft | 8 km |
| BLU | 2500 ft | 8 km |
| WHT | 1500 ft | 5 km |
| GRN | 700 ft | 3.7 km |
| YLO | 300 ft | 1.6 km |
| AMB | 200 ft | 800 m |
| RED | less than for AMB | |

## TAF tab

The TAF is the forecast for the airport. The app divides it into periods and translates each of them into plain text. All times are in UTC.

![Forecast in the TAF tab](images/taf.png)

- **Main periods** use the full width. They describe the prevailing weather.
- **Indented periods** are deviations from it. A note such as "Temporarily" or "40 % probability" says how likely or how long they are.
- **Now** marks all periods that apply at the moment.
- **Arrival** marks the periods at the planned time of arrival, if the airport is the destination of your [flight plan](#simbrief-tab).
- The label on the right is the flight category of the period.
- The original TAF is below the periods.

If the airport has no valid TAF, the app uses the nearest one and tells you which one.

## SimBrief tab

This tab is optional. It shows your latest flight plan from [SimBrief](https://www.simbrief.com) in short form.

![Flight plan in the SimBrief tab](images/simbrief.png)

### Entering your Pilot ID

You find your Pilot ID on simbrief.com in the account settings. It consists of digits only and has to be entered once.

Open the SimBrief tab, type your Pilot ID into the field and click on **Save**.

### Using the flight plan

- Click on the ICAO code of the departure, destination or alternate to see its METAR and TAF.
- The label on the right is the current flight category. If the airport has no METAR of its own, the station used is next to it.
- **Load flight plan** gets your latest flight plan from SimBrief.

The app loads the flight plan when you open the tab for the first time after the start of the simulator. After that, it keeps this plan until you click on **Load flight plan**. So you can already plan another flight in SimBrief without losing the current one.

### Warning about an old flight plan

A warning appears if the planned departure was more than two hours ago. The runways, the weather and the alternate of the plan may then be outdated, so you should update the flight in SimBrief. In the air, the warning only appears two hours after the planned arrival. The app compares the plan with the real time, not with the time in the simulator.

### Privacy

To delete your Pilot ID, click on **Change Pilot ID** and then on **Delete**. The Pilot ID is stored on your computer only and sent to simbrief.com to load the flight plan. Without a Pilot ID, the app does not connect to the internet.

## Units and language

At the bottom of the METAR tab, you can change how the app shows the values. It remembers your choice.

![Units and language](images/settings.png)

- **Language:** the app follows the language of the simulator, or it is always in English. This choice is only there if the simulator runs in another supported language.
- **°C / °F** for temperatures
- **hPa / inHg** for the QNH
- **DA on / DA off** shows or hides the density altitude

## Good to know

- **Real weather:** METAR and TAF always describe the real weather. If a weather preset is active in the simulator, they do not match the weather you see. The app then shows a notice.
- **Times** are in UTC ("Z").
- **Density altitude** is an approximation and can be negative in cold weather. This is not an error.
- **MSFS 2020:** the app does not work there, because it needs the tablet of MSFS 2024.
- **Flow Pro:** the same functions are available as a widget for Flow Pro by //42 (Parallel 42), named Metar2.

## Help and license

Questions, errors and ideas are welcome at [github.com/a-peter/MetarEFB](https://github.com/a-peter/MetarEFB/issues). Please include the ICAO code and the METAR. The translations have not been checked by native speakers in every language, so corrections are welcome, too.

The app is free and open source (MIT license). METAR parsing is adapted from [metar-parser](https://github.com/fboes/metar-parser) by Frank Boës (MIT license).

This app is not made, endorsed or supported by Navigraph. SimBrief is a registered trademark of Navigraph. Flight plans: Copyright © SimBrief / Navigraph.
