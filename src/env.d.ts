declare module "*.css" {
  const text: string;
  export default text;
}

/** Shared between successive versions of the bundle, so a new build can replace the page in place. */
interface MetarHot {
  build: string;
  createPage: (bus: import("@microsoft/msfs-sdk").EventBus) => import("@microsoft/msfs-sdk").VNode;
  slots: Set<{ refresh(): void }>;
  /** Last request, repeated after a hot swap. */
  last?: { type: "airport"; ident: string } | { type: "position" };
  /** The loaded flight plan stays the same until the user loads another one, also if the page is rebuilt. */
  flight?: import("./simbrief").FlightPlan;
}

interface Window {
  __ape42MetarHot?: MetarHot;
}
