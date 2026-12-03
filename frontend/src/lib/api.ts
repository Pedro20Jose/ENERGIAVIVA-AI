/**
 * ENERGIAVIVA AI - API Client
 * Typed HTTP client for backend communication.
 *
 * This module is a plain browser `fetch` client consumed by Client Components.
 * The base URL comes from `NEXT_PUBLIC_API_URL`, which Next.js inlines at
 * build time (see node_modules/next/dist/docs/01-app/02-guides/environment-variables.md);
 * it must be set before `next build` on Vercel.
 *
 * Every backend calculation endpoint returns the shape
 * `{ result, formula_str, units }` (CalculationResponse); callers read `result`.
 */

import {
  EnergyCalculationRequest,
  EnergyCalculationResponse,
  CalculationResponse,
  AnomalyDetectionRequest,
  AnomalyDetectionResponse,
  EhdeRequest,
  EhdeResult,
  ScenarioRequest,
  ScenarioCompareRequest,
  ScenarioResult,
  OptimizeRequest,
  OptimizeResult,
  DemoDatasetResponse,
  RecommendationRequest,
  RecommendationResponse,
} from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** How long the connection probe waits before treating the backend as asleep, ms. */
const HEALTH_TIMEOUT_MS = 5000;

/** How long the demo dataset request waits (free-tier cold start included), ms. */
const DEMO_TIMEOUT_MS = 90000;

/** Origin of an {@link APIError}. */
export type APIErrorKind = "network" | "timeout" | "http";

/**
 * Error raised by every client call. It distinguishes:
 * - `network`: the backend could not be reached at all (`status === 0`).
 * - `timeout`: the request was aborted by its own timeout (backend slow/asleep).
 * - `http`: the backend answered with a non-2xx status (`status` is that code).
 *
 * `detail` is a human-readable message: the FastAPI `detail` string, the
 * Pydantic 422 error array flattened to text, a 413 "payload too large" note,
 * or the underlying network/timeout reason.
 */
export class APIError extends Error {
  readonly status: number;
  readonly detail?: string;
  readonly kind: APIErrorKind;

  constructor(
    message: string,
    status: number,
    detail?: string,
    kind?: APIErrorKind
  ) {
    super(message);
    this.name = "APIError";
    this.status = status;
    this.detail = detail;
    this.kind = kind ?? (status === 0 ? "network" : "http");
  }
}

/** One item of a FastAPI/Pydantic 422 validation error array. */
interface FastAPIValidationItem {
  loc?: Array<string | number>;
  msg?: string;
  type?: string;
}

/**
 * Turn a FastAPI error body into readable text. Handles the `detail` string of
 * `HTTPException`, the 422 array of Pydantic validation errors, and a bare 413.
 * Returns "" when nothing useful can be extracted (the caller falls back to the
 * HTTP status text).
 */
function formatErrorDetail(status: number, body: unknown): string {
  const detail =
    body && typeof body === "object" && "detail" in body
      ? (body as { detail: unknown }).detail
      : undefined;

  if (typeof detail === "string" && detail.trim() !== "") {
    return detail;
  }

  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        const v = item as FastAPIValidationItem;
        const loc = Array.isArray(v.loc)
          ? v.loc.filter((part) => part !== "body").join(".")
          : "";
        const msg = v.msg ?? "invalid value";
        return loc ? `${loc}: ${msg}` : msg;
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join("; ");
  }

  if (detail != null && typeof detail !== "string") {
    try {
      return JSON.stringify(detail);
    } catch {
      /* fall through to the status-based messages below */
    }
  }

  if (status === 413) {
    return "Payload too large: reduce the dataset size and try again";
  }

  return "";
}

/** True when a rejection is an aborted fetch (DOMException or Error named AbortError). */
function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

/** Options for {@link fetchAPI}: the standard `RequestInit` plus an optional timeout. */
interface FetchOptions extends RequestInit {
  /**
   * Abort the request after this many ms via AbortController. Omit to wait
   * indefinitely. On timeout the call rejects with an {@link APIError} of
   * kind `"timeout"`. When set, this supersedes any `signal` passed in.
   */
  timeoutMs?: number;
}

/** Generic fetch wrapper: JSON in/out, timeout support and normalized errors. */
async function fetchAPI<T>(
  endpoint: string,
  options: FetchOptions = {}
): Promise<T> {
  const { timeoutMs, signal, ...rest } = options;
  const url = `${API_BASE}${endpoint}`;

  const controller = timeoutMs != null ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  const effectiveSignal = controller ? controller.signal : signal;

  // Only send a JSON content type when there is a body, so GET requests
  // (/health, /api/demo/dataset) avoid an unnecessary CORS preflight.
  const baseHeaders: Record<string, string> =
    rest.body !== undefined ? { "Content-Type": "application/json" } : {};

  try {
    const response = await fetch(url, {
      ...rest,
      signal: effectiveSignal,
      headers: { ...baseHeaders, ...rest.headers },
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({} as unknown));
      throw new APIError(
        `API Error: ${response.status}`,
        response.status,
        formatErrorDetail(response.status, body) || response.statusText
      );
    }

    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof APIError) throw error;
    if (isAbortError(error)) {
      throw new APIError(
        `Request timed out after ${timeoutMs} ms`,
        0,
        "The backend did not respond in time; it may be waking up",
        "timeout"
      );
    }
    throw new APIError(
      `Connection error: Unable to reach backend at ${API_BASE}`,
      0,
      error instanceof Error ? error.message : "Unknown error",
      "network"
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Energy calculation endpoints. Each returns `{ result, formula_str, units }`. */
export const EnergyAPI = {
  /** POST /api/calculations/energy → `result` is the energy in kWh. */
  calculate: async (
    data: EnergyCalculationRequest
  ): Promise<EnergyCalculationResponse> => {
    return fetchAPI<EnergyCalculationResponse>("/api/calculations/energy", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  /** POST /api/calculations/cost → `result` is the cost in USD. */
  calculateCost: async (
    energyKwh: number,
    tariff: number
  ): Promise<CalculationResponse> => {
    return fetchAPI<CalculationResponse>("/api/calculations/cost", {
      method: "POST",
      body: JSON.stringify({ energy_kwh: energyKwh, tariff_usd_kwh: tariff }),
    });
  },

  /** POST /api/calculations/carbon → `result` is the footprint in kg CO2. */
  calculateCarbon: async (
    energyKwh: number,
    factor: number
  ): Promise<CalculationResponse> => {
    return fetchAPI<CalculationResponse>("/api/calculations/carbon", {
      method: "POST",
      body: JSON.stringify({ energy_kwh: energyKwh, emission_factor: factor }),
    });
  },

  /** POST /api/calculations/power-factor → `result` is the power factor (0-1). */
  calculatePowerFactor: async (
    activePowerW: number,
    apparentPowerVA: number
  ): Promise<CalculationResponse> => {
    return fetchAPI<CalculationResponse>("/api/calculations/power-factor", {
      method: "POST",
      body: JSON.stringify({
        active_power_w: activePowerW,
        apparent_power_va: apparentPowerVA,
      }),
    });
  },

  /** POST /api/calculations/load-factor → `result` is the load factor (dimensionless). */
  calculateLoadFactor: async (
    energyKwh: number,
    peakPowerKw: number,
    hours: number
  ): Promise<CalculationResponse> => {
    return fetchAPI<CalculationResponse>("/api/calculations/load-factor", {
      method: "POST",
      body: JSON.stringify({
        energy_kwh: energyKwh,
        peak_power_kw: peakPowerKw,
        hours,
      }),
    });
  },

  /** POST /api/calculations/joule-losses → `result` is the loss in W. */
  calculateJouleLosses: async (
    currentA: number,
    resistanceOhm: number
  ): Promise<CalculationResponse> => {
    return fetchAPI<CalculationResponse>("/api/calculations/joule-losses", {
      method: "POST",
      body: JSON.stringify({ current_a: currentA, resistance_ohm: resistanceOhm }),
    });
  },
};

/** Anomaly detection endpoints. */
export const AnomalyAPI = {
  detect: async (
    data: AnomalyDetectionRequest
  ): Promise<AnomalyDetectionResponse> => {
    return fetchAPI<AnomalyDetectionResponse>("/api/anomalies/detect", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  detectZScore: async (readings: number[], threshold = 3.0) => {
    return AnomalyAPI.detect({ readings, method: "zscore", threshold });
  },

  detectIQR: async (readings: number[]) => {
    return AnomalyAPI.detect({ readings, method: "iqr" });
  },

  detectIsolationForest: async (readings: number[], contamination = 0.05) => {
    return AnomalyAPI.detect({
      readings,
      method: "isolation_forest",
      contamination,
    });
  },
};

// ============================================================================
// Clients for endpoints added later in the backend lane. Signatures follow
// design.md and the contracts in lib/types.ts; the backend creates these
// endpoints in tasks 3.5 (EHDE), 4.2 (simulation) and 5.2 (demo). The frontend
// integration tasks 6.x verify the live contract against a running backend.
// ============================================================================

/**
 * EHDE hybrid analysis — POST /api/ehde/analyze (backend task 3.5; contract
 * confirmed in task 6.2). The body forbids unknown keys and needs the readings
 * in time order with local timestamps and their offset; a rejection is HTTP
 * 422 with the Pydantic detail. Check the response with `isEhdeResult`
 * (lib/storage.ts) before using it.
 */
export const EhdeAPI = {
  analyze: async (data: EhdeRequest): Promise<EhdeResult> => {
    return fetchAPI<EhdeResult>("/api/ehde/analyze", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
};

/** Scenario simulator — POST /api/simulation/* (backend task 4.2). */
export const SimulationAPI = {
  /** Base scenario against an explicit alternative. */
  compare: async (data: ScenarioCompareRequest): Promise<ScenarioResult> => {
    return fetchAPI<ScenarioResult>("/api/simulation/compare", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  /** Base scenario with combined improvement measures. */
  scenario: async (data: ScenarioRequest): Promise<ScenarioResult> => {
    return fetchAPI<ScenarioResult>("/api/simulation/scenario", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
};

/** Discrete optimizer — POST /api/optimization/optimize (backend task 8.2). */
export const OptimizationAPI = {
  /**
   * Evaluate every non-empty combination of the candidates with the Simulator.
   * HTTP 200 also when nothing is feasible (`status: "no_feasible_solution"`).
   */
  optimize: async (data: OptimizeRequest): Promise<OptimizeResult> => {
    return fetchAPI<OptimizeResult>("/api/optimization/optimize", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
};

/**
 * Recommendation_Engine — POST /api/recommendations/generate (backend task 9.2).
 * At most 500 findings and 500 simulations; ids must be unique across both
 * lists. Invalid bodies or repeated ids answer HTTP 422 with the detail.
 * Check the response with `isRecommendationResponse` (lib/storage.ts).
 */
export const RecommendationAPI = {
  generate: async (data: RecommendationRequest): Promise<RecommendationResponse> => {
    return fetchAPI<RecommendationResponse>("/api/recommendations/generate", {
      method: "POST",
      body: JSON.stringify({ findings: data.findings, simulations: data.simulations }),
    });
  },
};

/** Reproducible demo dataset — GET /api/demo/dataset (backend task 5.2). */
export const DemoAPI = {
  /**
   * Fetch a synthetic dataset. `seed` makes it reproducible; `profile` selects
   * the catalogue of cases (defaults to "full", per design.md generate_dataset).
   */
  dataset: async (seed: number, profile = "full"): Promise<DemoDatasetResponse> => {
    const query = new URLSearchParams({ seed: String(seed), profile });
    // The "full" profile is a few thousand readings; give a cold start time to answer.
    return fetchAPI<DemoDatasetResponse>(`/api/demo/dataset?${query.toString()}`, { timeoutMs: DEMO_TIMEOUT_MS });
  },
};

// ============================================================================
// Health / connection indicator (Req 14.5, 19.2)
// ============================================================================

/** Body returned by GET /health. */
export interface HealthResponse {
  /** Service status, e.g. "ok". No unit. */
  status: string;
  /** Backend version string, when present. No unit. */
  version?: string;
  /** Service name, when present. No unit. */
  service?: string;
}

/** Connection state the UI indicator shows. */
export type ConnectionStatus = "connected" | "waking" | "disconnected";

/** Typed outcome of a connection probe; never throws. */
export interface ConnectionResult {
  /** Resolved state: reachable, timing out (likely a cold start), or unreachable. No unit. */
  status: ConnectionStatus;
  /** Round-trip time when `status` is "connected", ms; null otherwise. */
  latencyMs: number | null;
  /** Parsed /health body when connected; null otherwise. */
  detail: HealthResponse | null;
  /** English explanation; the UI translates by `status`. Text, no unit. */
  message: string;
}

/** Health check. */
export const HealthAPI = {
  /** Raw GET /health. Throws {@link APIError} on failure. */
  check: async (): Promise<HealthResponse> => {
    return fetchAPI<HealthResponse>("/health");
  },

  /**
   * Probe the backend for the connection indicator. Never throws: a timeout
   * means the free-tier service is likely waking from sleep (Render suspends
   * idle services and takes ~1 min to restart), while a network error means it
   * is unreachable. The UI stays usable with local data in both cases.
   */
  connection: async (
    timeoutMs: number = HEALTH_TIMEOUT_MS
  ): Promise<ConnectionResult> => {
    const start = Date.now();
    try {
      const detail = await fetchAPI<HealthResponse>("/health", { timeoutMs });
      return {
        status: "connected",
        latencyMs: Date.now() - start,
        detail,
        message: "Backend connected",
      };
    } catch (error) {
      if (error instanceof APIError && error.kind === "timeout") {
        return {
          status: "waking",
          latencyMs: null,
          detail: null,
          message: "Backend is waking up (free-tier cold start); retrying shortly",
        };
      }
      return {
        status: "disconnected",
        latencyMs: null,
        detail: null,
        message: "Backend unreachable; working with local data",
      };
    }
  },
};

export { API_BASE };
