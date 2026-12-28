import { DataStore } from "@microsoft/msfs-sdk";

export interface Settings {
  tab: "metar" | "taf" | "flight";
  /** SimBrief's number of the user, whose flight plan is shown. Empty if not entered yet. */
  pilotId: string;
  celsius: boolean;
  hpa: boolean;
  showDensityAltitude: boolean;
  /** Runway filter of the nearby list, in feet. */
  minRunwayFt: number;
  /** Surface filter of the nearby airports. */
  runwaySurface: "all" | "hard" | "soft";
  /** Whether nearby airports are shown on a map instead of in a list. */
  nearbyMap: boolean;
  mapStyle: "terrain" | "satellite" | "plain";
  /** Whether the explanation of the METAR is unfolded. */
  showDetails: boolean;
  /** Whether the frequencies are unfolded. */
  showFrequencies: boolean;
  /** Whether the app is in English, whatever the language of the simulator is. */
  english: boolean;
}

const KEY = "ape42-metar-settings";
const DEFAULTS: Settings = {
  tab: "metar",
  pilotId: "",
  celsius: true,
  hpa: true,
  showDensityAltitude: true,
  minRunwayFt: 0,
  runwaySurface: "all",
  nearbyMap: false,
  mapStyle: "terrain",
  showDetails: false,
  showFrequencies: false,
  english: false,
};

export function loadSettings(): Settings {
  try {
    const stored = DataStore.get<string>(KEY);
    return { ...DEFAULTS, ...(stored ? JSON.parse(stored) : {}) };
  } catch (e) {
    console.error("METAR: could not read settings", e);
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  DataStore.set(KEY, JSON.stringify(settings));
}
