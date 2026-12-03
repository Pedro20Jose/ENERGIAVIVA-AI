/**
 * ENERGIAVIVA AI - Demo Data
 * Simulated data for demonstration purposes
 * Clearly identified as SIMULATED - not real measurements
 */

import { Installation, Equipment, EnergyReading } from "./types";

export const DEMO_INSTALLATIONS: Installation[] = [
  {
    id: "demo-inst-001",
    name: "Planta Industrial Mendoza",
    location: "Mendoza, Argentina",
    createdAt: "2024-01-15T08:00:00Z",
    updatedAt: "2024-01-15T08:00:00Z",
    active: true,
  },
  {
    id: "demo-inst-002",
    name: "Centro de Datos Buenos Aires",
    location: "Buenos Aires, Argentina",
    createdAt: "2024-02-01T10:00:00Z",
    updatedAt: "2024-02-01T10:00:00Z",
    active: true,
  },
];

export const DEMO_EQUIPMENT: Equipment[] = [
  {
    id: "demo-eq-001",
    installationId: "demo-inst-001",
    name: "Compresor Principal A",
    type: "compresor",
    powerRating: 15000,
    serialNumber: "CMP-2024-001",
    createdAt: "2024-01-15T08:00:00Z",
    updatedAt: "2024-01-15T08:00:00Z",
    active: true,
  },
  {
    id: "demo-eq-002",
    installationId: "demo-inst-001",
    name: "Motor Bomba B",
    type: "motor",
    powerRating: 7500,
    serialNumber: "MTR-2024-002",
    createdAt: "2024-01-15T08:00:00Z",
    updatedAt: "2024-01-15T08:00:00Z",
    active: true,
  },
  {
    id: "demo-eq-003",
    installationId: "demo-inst-002",
    name: "UPS Principal",
    type: "ups",
    powerRating: 50000,
    serialNumber: "UPS-2024-003",
    createdAt: "2024-02-01T10:00:00Z",
    updatedAt: "2024-02-01T10:00:00Z",
    active: true,
  },
  {
    id: "demo-eq-004",
    installationId: "demo-inst-002",
    name: "Sistema Refrigeración",
    type: "refrigeracion",
    powerRating: 25000,
    serialNumber: "REF-2024-004",
    createdAt: "2024-02-01T10:00:00Z",
    updatedAt: "2024-02-01T10:00:00Z",
    active: true,
  },
];

export const DEMO_READINGS: EnergyReading[] = [
  // Compresor Principal A - lecturas normales con una anomalía
  {
    id: "demo-reading-001",
    equipmentId: "demo-eq-001",
    timestamp: "2024-03-01T08:00:00Z",
    powerW: 14500,
    durationH: 8,
    energyKwh: 116.0,
    costUsd: 17.40,
    carbonKgCo2: 27.03,
    createdAt: "2024-03-01T16:00:00Z",
  },
  {
    id: "demo-reading-002",
    equipmentId: "demo-eq-001",
    timestamp: "2024-03-02T08:00:00Z",
    powerW: 14800,
    durationH: 8,
    energyKwh: 118.4,
    costUsd: 17.76,
    carbonKgCo2: 27.59,
    createdAt: "2024-03-02T16:00:00Z",
  },
  {
    id: "demo-reading-003",
    equipmentId: "demo-eq-001",
    timestamp: "2024-03-03T08:00:00Z",
    powerW: 14600,
    durationH: 8,
    energyKwh: 116.8,
    costUsd: 17.52,
    carbonKgCo2: 27.21,
    createdAt: "2024-03-03T16:00:00Z",
  },
  {
    id: "demo-reading-004",
    equipmentId: "demo-eq-001",
    timestamp: "2024-03-04T08:00:00Z",
    powerW: 25000, // ANOMALÍA: consumo inusualmente alto
    durationH: 8,
    energyKwh: 200.0,
    costUsd: 30.00,
    carbonKgCo2: 46.60,
    createdAt: "2024-03-04T16:00:00Z",
  },
  {
    id: "demo-reading-005",
    equipmentId: "demo-eq-001",
    timestamp: "2024-03-05T08:00:00Z",
    powerW: 14700,
    durationH: 8,
    energyKwh: 117.6,
    costUsd: 17.64,
    carbonKgCo2: 27.40,
    createdAt: "2024-03-05T16:00:00Z",
  },
  // Motor Bomba B
  {
    id: "demo-reading-006",
    equipmentId: "demo-eq-002",
    timestamp: "2024-03-01T08:00:00Z",
    powerW: 7200,
    durationH: 12,
    energyKwh: 86.4,
    costUsd: 12.96,
    carbonKgCo2: 20.13,
    createdAt: "2024-03-01T20:00:00Z",
  },
  {
    id: "demo-reading-007",
    equipmentId: "demo-eq-002",
    timestamp: "2024-03-02T08:00:00Z",
    powerW: 7300,
    durationH: 12,
    energyKwh: 87.6,
    costUsd: 13.14,
    carbonKgCo2: 20.41,
    createdAt: "2024-03-02T20:00:00Z",
  },
  {
    id: "demo-reading-008",
    equipmentId: "demo-eq-002",
    timestamp: "2024-03-03T08:00:00Z",
    powerW: 7150,
    durationH: 12,
    energyKwh: 85.8,
    costUsd: 12.87,
    carbonKgCo2: 19.99,
    createdAt: "2024-03-03T20:00:00Z",
  },
  // UPS Principal - datos normales
  {
    id: "demo-reading-009",
    equipmentId: "demo-eq-003",
    timestamp: "2024-03-01T00:00:00Z",
    powerW: 48000,
    durationH: 24,
    energyKwh: 1152.0,
    costUsd: 172.80,
    carbonKgCo2: 268.42,
    createdAt: "2024-03-02T00:00:00Z",
  },
  {
    id: "demo-reading-010",
    equipmentId: "demo-eq-003",
    timestamp: "2024-03-02T00:00:00Z",
    powerW: 47500,
    durationH: 24,
    energyKwh: 1140.0,
    costUsd: 171.00,
    carbonKgCo2: 265.62,
    createdAt: "2024-03-03T00:00:00Z",
  },
  // Sistema Refrigeración
  {
    id: "demo-reading-011",
    equipmentId: "demo-eq-004",
    timestamp: "2024-03-01T00:00:00Z",
    powerW: 22000,
    durationH: 24,
    energyKwh: 528.0,
    costUsd: 79.20,
    carbonKgCo2: 123.02,
    createdAt: "2024-03-02T00:00:00Z",
  },
  {
    id: "demo-reading-012",
    equipmentId: "demo-eq-004",
    timestamp: "2024-03-02T00:00:00Z",
    powerW: 23500,
    durationH: 24,
    energyKwh: 564.0,
    costUsd: 84.60,
    carbonKgCo2: 131.41,
    createdAt: "2024-03-03T00:00:00Z",
  },
];

/** Get all demo readings for a specific equipment */
export function getDemoReadingsByEquipment(equipmentId: string): number[] {
  return DEMO_READINGS
    .filter(r => r.equipmentId === equipmentId)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    .map(r => r.powerW);
}

/** Check if currently in demo mode */
export function isDemoData(id: string): boolean {
  return id.startsWith("demo-");
}

/** Label for demo data */
export const DEMO_LABEL = {
  es: "📊 DATOS SIMULADOS — Solo para demostración",
  en: "📊 SIMULATED DATA — For demonstration only",
};
