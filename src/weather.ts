// Tells whether the simulator uses live weather. With a weather preset, its METARs still describe the real weather.

/** The part used here of the simulator's WeatherPresetData. */
interface WeatherPreset {
  /** 0 is live weather. */
  index: number;
  /** A localisation key such as "TT:MENU.WEATHERTYPE_9CLEAR_SKY", or the name of a user's own preset. */
  sPresetName: string;
}

const INTERVAL_MS = 2000;

export class WeatherPresetWatcher {
  private readonly listener = RegisterViewListener("JS_LISTENER_WEATHER");
  private readonly timer: number;

  private readonly handleUpdate = (preset: WeatherPreset | null): void => {
    if (!preset) return;
    this.onUpdate(preset.index === 0 ? null : Utils.Translate(preset.sPresetName) || preset.sPresetName);
  };

  /** `onUpdate` gets the name of the active preset, or null for live weather. */
  constructor(private readonly onUpdate: (presetName: string | null) => void) {
    this.listener.on("UpdatePreset", this.handleUpdate);
    // The simulator does not report a change to the EFB by itself. It only answers the view that asks.
    const ask = (): void => this.listener.trigger("ASK_UPDATE_PRESET");
    ask();
    this.timer = window.setInterval(ask, INTERVAL_MS);
  }

  public destroy(): void {
    window.clearInterval(this.timer);
    this.listener.off("UpdatePreset", this.handleUpdate); // others may use the same listener, so it stays registered
  }
}
