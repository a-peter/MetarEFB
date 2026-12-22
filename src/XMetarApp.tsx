import { App, AppView, AppViewProps, Efb, RequiredProps, TVNode } from "@efb/efb-api";
import { DisplayComponent, EventBus, FSComponent, VNode } from "@microsoft/msfs-sdk";
import css from "./style.css";
import { XMetarPage } from "./XMetarPage";

// Where this script was loaded from: the installed package (coui://...) or the dev server (http://...).
const SCRIPT_URL = (document.currentScript as HTMLScriptElement | null)?.src || "";
const BASE_URL = SCRIPT_URL.replace(/\/[^/]*$/, "") || "coui://html_ui/efb_ui/efb_apps/XMetarApp";
const BUILD = (SCRIPT_URL.match(/[?&]t=(\w+)/) || [])[1] || "unknown";

/**
 * The part of the app the EFB holds on to. It only contains an empty slot; the actual page is put into it
 * and can be replaced at runtime. Changes to this file therefore need a reload of the EFB, all others do not.
 */
class XMetarAppView extends AppView<RequiredProps<AppViewProps, "bus">> {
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
    window.__xmetarHot?.slots.add(this);
    this.refresh();
  }

  public refresh(): void {
    this.removePage();
    this.page = window.__xmetarHot?.createPage(this.bus);
    if (this.page) FSComponent.render(this.page, this.slotRef.instance);
  }

  private removePage(): void {
    if (this.page?.instance instanceof DisplayComponent) this.page.instance.destroy();
    this.page = undefined;
    this.slotRef.instance.innerHTML = "";
  }

  public destroy(): void {
    window.__xmetarHot?.slots.delete(this);
    this.removePage();
    super.destroy();
  }

  public render(): VNode {
    return (
      <div class="xmetar-app">
        <div class="xmetar-slot" ref={this.slotRef} />
      </div>
    );
  }
}

class XMetarApp extends App {
  public get name(): string {
    return "xMETAR";
  }

  public get internalName(): string {
    return "XMetarApp";
  }

  public get icon(): string {
    return `${BASE_URL}/Assets/app-icon.svg`;
  }

  public render(): TVNode<XMetarAppView> {
    return <XMetarAppView bus={this.bus} />;
  }
}

function applyStyle(): void {
  let style = document.getElementById("xmetar-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "xmetar-style";
    document.head.appendChild(style);
  }
  style.textContent = css;
}

const createPage = (bus: EventBus): VNode => <XMetarPage bus={bus} />;

applyStyle();
if (window.__xmetarHot) {
  // Already registered: this is a newer build, so only swap the page.
  window.__xmetarHot.build = BUILD;
  window.__xmetarHot.createPage = createPage;
  window.__xmetarHot.slots.forEach((slot) => slot.refresh());
} else {
  Efb.use(XMetarApp);
  window.__xmetarHot = { build: BUILD, createPage, slots: new Set() };
}
