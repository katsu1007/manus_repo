export interface ElectricalPoint {
  x: number;
  y: number;
}

export interface ElectricalSymbolInput {
  id: string;
  name: string;
  center: ElectricalPoint;
}

export interface ElectricalZoneInput {
  id: string;
  name: string;
  polygon: number[][];
  ceilingHeightMm?: number;
  floorAreaM2?: number;
  perimeterM?: number;
  symbols?: ElectricalSymbolInput[];
}

export interface ElectricalDoorInput {
  id: string;
  zone_id: string;
  center: ElectricalPoint;
  width_mm: number;
}

export interface ElectricalDesignInput {
  zones: ElectricalZoneInput[];
  doors?: ElectricalDoorInput[];
}

export interface ElectricalDesignOptions {
  utilizationFactor?: number;
  maintenanceFactor?: number;
  lightingSlack?: number;
  outletSpacingMm?: number;
  outletHeightMm?: number;
  switchHeightMm?: number;
  wallOffsetMm?: number;
  homeRunFactor?: number;
  cableSlack?: number;
  board?: {
    id?: string;
    name?: string;
    circuits?: number;
    position?: ElectricalPoint;
  };
}

export interface ElectricalLight {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  lumens: number;
  watt: number;
  mounting: 'ceiling';
}

export interface ElectricalOutlet {
  id: string;
  type: string;
  name: string;
  purpose: 'general' | 'desk' | 'ac' | 'kitchen';
  x: number;
  y: number;
  wall_x: number;
  wall_y: number;
  height_mm: number;
  symbol_id?: string;
}

export interface ElectricalSwitch {
  id: string;
  type: string;
  name: string;
  near_door: string | null;
  x: number;
  y: number;
  height_mm: number;
}

export interface ElectricalZoneResult {
  id: string;
  name: string;
  room_type: string;
  floor_area_m2: number;
  perimeter_m: number;
  ceiling_height_mm: number;
  target_illuminance_lx: number;
  required_lumens_lm: number;
  fixture_type: string;
  fixture_name: string;
  light_count: number;
  outlet_count: number;
  general_outlet_count: number;
  dedicated_outlet_count: number;
  switch_count: number;
  lights: ElectricalLight[];
  outlets: ElectricalOutlet[];
  switches: ElectricalSwitch[];
  wiring: {
    ceiling_m: number;
    switch_drop_m: number;
    outlet_drop_m: number;
    home_run_m: number;
    total_m: number;
    cable_2c_m: number;
    cable_3c_m: number;
    conduit_m: number;
    ceiling_edges: Array<{ from: ElectricalPoint; to: ElectricalPoint; length_mm: number }>;
    home_run_segments: Array<{ from: ElectricalPoint; to: ElectricalPoint }>;
  };
}

export interface ElectricalDesignResult {
  method: string;
  status: string;
  settings: Record<string, number>;
  fixture_types: Array<Record<string, unknown>>;
  board: {
    id: string;
    name: string;
    circuits: number;
    x: number;
    y: number;
    zone_id: string | null;
    zone_name: string | null;
    circuit_breakdown: Record<string, number>;
  };
  zones: ElectricalZoneResult[];
  totals: Record<string, number>;
  assumptions: string[];
}

export function buildElectricalDesign(input: ElectricalDesignInput, options?: ElectricalDesignOptions): ElectricalDesignResult;
