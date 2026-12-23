import { App, AppView, AppViewProps, Efb, RequiredProps, TVNode } from "@efb/efb-api";
import { DisplayComponent, EventBus, FSComponent, VNode } from "@microsoft/msfs-sdk";
import css from "./style.css";
import { MetarPage } from "./MetarPage";

// Where this script was loaded from: the installed package (coui://...) or the dev server (http://...).
const SCRIPT_URL = (document.currentScript as HTMLScriptElement | null)?.src || "";
const BASE_URL = SCRIPT_URL.replace(/\/[^/]*$/, "") || "coui://html_ui/efb_ui/efb_apps/Ape42MetarApp";
const BUILD = (SCRIPT_URL.match(/[?&]t=(\w+)/) || [])[1] || "unknown";

/**
 * The part of the app the EFB holds on to. It only contains an empty slot; the actual page is put into it
 * and can be replaced at runtime. Changes to this file therefore need a reload of the EFB, all others do not.
 */
class MetarAppView extends AppView<RequiredProps<AppViewProps, "bus">> {
  private readonly slotRef = FSComponent.createRef<HTMLDivElement>();
  private page?: VNode;

  // This app renders its single page itself and has no use for the AppViewService.
  public onOpen(): void {}
  public onClose(): void {}
  public onResume(): void {}
  public onPause(): void {}
  public onUpdate(): void {}
  public routeGamepadInteractionEvent(): void {}

  public onAfterRender(node: VNode): void {
    super.onAfterRender(node);
    window.__ape42MetarHot?.slots.add(this);
    this.refresh();
  }

  public refresh(): void {
    this.removePage();
    this.page = window.__ape42MetarHot?.createPage(this.bus);
    if (this.page) FSComponent.render(this.page, this.slotRef.instance);
  }

  private removePage(): void {
    if (this.page?.instance instanceof DisplayComponent) this.page.instance.destroy();
    this.page = undefined;
    this.slotRef.instance.innerHTML = "";
  }

  public destroy(): void {
    window.__ape42MetarHot?.slots.delete(this);
    this.removePage();
    super.destroy();
  }

  public render(): VNode {
    return (
      <div class="ape42-metar-app">
        <div class="ape42-metar-slot" ref={this.slotRef} />
      </div>
    );
  }
}

class MetarApp extends App {
  public get name(): string {
    return "METAR";
  }

  public get internalName(): string {
    return "Ape42MetarApp";
  }

  public get icon(): string {
    return `${BASE_URL}/Assets/app-icon.svg`;
  }

  public render(): TVNode<MetarAppView> {
    return <MetarAppView bus={this.bus} />;
  }
}

function applyStyle(): void {
  let style = document.getElementById("ape42-metar-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "ape42-metar-style";
    document.head.appendChild(style);
  }
  style.textContent = css;
}

const createPage = (bus: EventBus): VNode => <MetarPage bus={bus} />;

applyStyle();
if (window.__ape42MetarHot) {
  // Already registered: this is a newer build, so only swap the page.
  window.__ape42MetarHot.build = BUILD;
  window.__ape42MetarHot.createPage = createPage;
  window.__ape42MetarHot.slots.forEach((slot) => slot.refresh());
} else {
  Efb.use(MetarApp);
  window.__ape42MetarHot = { build: BUILD, createPage, slots: new Set() };
}
