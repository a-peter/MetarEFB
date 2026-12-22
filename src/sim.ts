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

export interface Position {
  lat: number;
  lon: number;
}

const icaoKey = (icao: IcaoValue): string => `${icao.type}|${icao.region}|${icao.airport}|${icao.ident}`;

/** All access to simulator data goes through here (replaces Flow's `$api`). */
export class Sim {
  private readonly loader: FacilityLoader;
  private session?: Promise<NearestAirportSearchSession<NearestIcaoSearchSessionDataType.Struct>>;
  private readonly nearestIcaos = new Map<string, IcaoValue>();

  constructor(bus: EventBus) {
    this.loader = new FacilityLoader(FacilityRepository.getRepository(bus));
  }

  position(): Position {
    return {
      lat: SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
      lon: SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
    };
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
  async nearestAirports(pos: Position, maxItems: number): Promise<AirportFacility[]> {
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
}

export const airportIdent = (airport: AirportFacility): string => airport.icaoStruct.ident.trim();

/** Airport names arrive as localisation keys such as "TT:AIRPORTEK.EDDH.name". */
export const airportName = (airport: AirportFacility): string => Utils.Translate(airport.name) || "";
