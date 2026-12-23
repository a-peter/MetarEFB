import { DataStore } from "@microsoft/msfs-sdk";

export interface Settings {
  celsius: boolean;
  hpa: boolean;
  showDensityAltitude: boolean;
  /** Runway filter of the nearby list, in feet. */
  minRunwayFt: number;
  /** Whether the explanation of the METAR is unfolded. */
  showDetails: boolean;
  /** Whether the frequencies are unfolded. */
  showFrequencies: boolean;
  /** Whether the app is in English, whatever the language of the simulator is. */
  english: boolean;
}

const KEY = "ape42-xmetar-settings";
const DEFAULTS: Settings = {
  celsius: true,
  hpa: true,
  showDensityAltitude: true,
  minRunwayFt: 0,
  showDetails: false,
  showFrequencies: false,
  english: false,
};

export function loadSettings(): Settings {
  try {
    const stored = DataStore.get<string>(KEY);
    return { ...DEFAULTS, ...(stored ? JSON.parse(stored) : {}) };
  } catch (e) {
    console.error("xMETAR: could not read settings", e);
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  DataStore.set(KEY, JSON.stringify(settings));
}
