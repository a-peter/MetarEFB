import {
  AirportClassMask,
  AirportFacility,
  AirportFacilityDataFlags,
  EventBus,
  FacilityLoader,
  FacilityRepository,
  FacilitySearchType,
  FacilityType,
  IcaoValue,
  NearestAirportSearchSession,
  NearestIcaoSearchSessionDataType,
} from "@microsoft/msfs-sdk";
import { distanceNm } from "./geo";
import { isExpired, parseTaf, Taf } from "./taf";

export interface Position {
  lat: number;
  lon: number;
}

/** How many airports are asked for their TAF at the same time. */
const TAF_REQUESTS = 10;

const icaoKey = (icao: IcaoValue): string => `${icao.type}|${icao.region}|${icao.airport}|${icao.ident}`;

/** All access to simulator data goes through here (replaces Flow's `$api`). */
export class Sim {
  private readonly loader: FacilityLoader;
  private session?: Promise<NearestAirportSearchSession<NearestIcaoSearchSessionDataType.Struct>>;
  private readonly nearestIcaos = new Map<string, IcaoValue>();
  private lastSearch: Promise<unknown> = Promise.resolve();

  constructor(bus: EventBus) {
    this.loader = new FacilityLoader(FacilityRepository.getRepository(bus));
  }

  position(): Position {
    return {
      lat: SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
      lon: SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
    };
  }

  /** True heading in degrees. */
  heading(): number {
    return SimVar.GetSimVarValue("PLANE HEADING DEGREES TRUE", "degrees");
  }

  airborne(): boolean {
    return !SimVar.GetSimVarValue("SIM ON GROUND", "bool");
  }

  async findAirport(ident: string): Promise<AirportFacility | null> {
    // The search matches prefixes ("EDDH" also finds "EDDHL"), so pick the exact ident.
    const icaos = await this.loader.searchByIdentWithIcaoStructs(FacilitySearchType.Airport, ident, 20);
    const icao = icaos.find((i) => i.ident.trim() === ident);
    if (!icao) return null;
    return this.loader.tryGetFacility(
      FacilityType.Airport,
      icao,
      AirportFacilityDataFlags.Runways | AirportFacilityDataFlags.Frequencies,
    );
  }

  /** Airports with at least one runway, nearest first. */
  nearestAirports(pos: Position, maxItems: number): Promise<AirportFacility[]> {
    // One after the other, because all searches share a session
    const search = this.lastSearch.then(() => this.searchNearestAirports(pos, maxItems));
    this.lastSearch = search.catch(() => undefined);
    return search;
  }

  private async searchNearestAirports(pos: Position, maxItems: number): Promise<AirportFacility[]> {
    if (!this.session) {
      this.session = this.loader.startNearestSearchSessionWithIcaoStructs(FacilitySearchType.Airport).then((s) => {
        s.setAirportFilter(
          false,
          AirportClassMask.HardSurface |
            AirportClassMask.SoftSurface |
            AirportClassMask.AllWater |
            AirportClassMask.Private,
        );
        return s;
      });
    }
    const session = await this.session;
    // A session only reports what changed since its previous search.
    const result = await session.searchNearest(pos.lat, pos.lon, 200000, maxItems);
    result.removed.forEach((icao) => this.nearestIcaos.delete(icaoKey(icao)));
    result.added.forEach((icao) => this.nearestIcaos.set(icaoKey(icao), icao));

    const airports = await this.loader.getFacilitiesOfType(
      FacilityType.Airport,
      Array.from(this.nearestIcaos.values()),
      AirportFacilityDataFlags.Runways | AirportFacilityDataFlags.Frequencies,
    );
    const distance = (a: AirportFacility): number => distanceNm(pos.lat, pos.lon, a.lat, a.lon);
    return airports
      .filter((a): a is AirportFacility => a !== null && a.runways.length > 0)
      .sort((a, b) => distance(a) - distance(b));
  }

  /** METAR of the given station, else the one closest to the given position. */
  async metar(pos: Position, ident?: string): Promise<string | null> {
    const own = ident ? await this.loader.getMetar(ident) : undefined;
    const metar = own || (await this.loader.searchMetar(pos.lat, pos.lon));
    return metar ? metar.metarString : null;
  }

  /** METAR of the given station only. */
  async ownMetar(ident: string): Promise<string | null> {
    const metar = await this.loader.getMetar(ident);
    return metar ? metar.metarString : null;
  }

  /** Valid TAF of the given station, else the closest one to the given position. */
  async taf(pos: Position, ident?: string): Promise<Taf | null> {
    // The simulator keeps outdated TAFs, some are many days old. Like the METARs, they follow the real time.
    const now = new Date();
    const valid = (raw?: { tafString: string }): Taf | null => {
      const taf = raw ? parseTaf(raw.tafString, now) : null;
      return taf && !isExpired(taf, now) ? taf : null;
    };
    const own = ident ? valid(await this.loader.getTaf(ident)) : null;
    const closest = own || valid(await this.loader.searchTaf(pos.lat, pos.lon));
    if (closest) return closest;

    // The simulator only finds the closest station, so ask the airports around. Only those with a regular ICAO code have a TAF.
    const idents = (await this.nearestAirports(pos, 200)).map(airportIdent).filter((i) => /^[A-Z]{4}$/.test(i));
    for (let i = 0; i < idents.length; i += TAF_REQUESTS) {
      const tafs = await Promise.all(idents.slice(i, i + TAF_REQUESTS).map((id) => this.loader.getTaf(id)));
      const found = tafs.map(valid).filter((taf) => taf !== null)[0];
      if (found) return found;
    }
    return null;
  }
}

export const airportIdent = (airport: AirportFacility): string => airport.icaoStruct.ident.trim();

/** Airport names arrive as localisation keys such as "TT:AIRPORTEK.EDDH.name". */
export const airportName = (airport: AirportFacility): string => Utils.Translate(airport.name) || "";
