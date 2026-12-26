import { pool } from "./db.ts";

export interface NewStation {
  code: string;
  name: string;
  latitude: number;
  longitude: number;
}
export interface Station extends NewStation {
  id: number;
}
export interface Reading {
  takenAt: Date;
  temperatureC: number;
  rainfallMm: number;
}

// Part 2: write each function with a parameterized query, pool.query(sql, values).

/** Inserts a station and returns it with its new id. */
export async function createStation(station: NewStation): Promise<Station> {
  throw new Error("createStation is not written yet");
}

/** Every station, ordered by code. */
export async function listStations(): Promise<Station[]> {
  throw new Error("listStations is not written yet");
}

/** The station with this code, or null. */
export async function findStation(code: string): Promise<Station | null> {
  throw new Error("findStation is not written yet");
}

/** Inserts the readings of one station in a single statement; returns how many. */
export async function addReadings(stationId: number, readings: Reading[]): Promise<number> {
  throw new Error("addReadings is not written yet");
}
