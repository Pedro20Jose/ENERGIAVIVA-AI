/**
 * ENERGIAVIVA AI - content of the "Energy intelligence without limits"
 * showcase (V8, task 5.1, Req 4.4).
 *
 * Six static cards for `CircularCarousel`. Every card has an original inline
 * SVG illustration (no external images), a bilingual title and blurb, and the
 * path of an existing page of the app (`page.tsx` switches on these strings;
 * `Layout`'s `useNavigation()` ignores any other path).
 *
 * Illustrations use flat colours with opacity and no `id`/`url(#…)`
 * references, so any number of copies can live on one page without clashes.
 * They are static, so they need no reduced-motion handling.
 *
 * Original work, MIT licence, part of ENERGIAVIVA AI.
 */

import type { ReactElement } from "react";
import type { Language } from "@/lib/types";

/** Paths that `app/page.tsx` renders (see `NAV_SECTIONS` in `Layout.tsx`). */
export type AppPath =
  | "/"
  | "/installations"
  | "/equipment"
  | "/readings"
  | "/discovery"
  | "/recommendations"
  | "/simulation"
  | "/optimizer"
  | "/reports"
  | "/settings";

export type Bilingual = Record<Language, string>;

export interface IllustrationProps {
  className?: string;
}

export interface ShowcaseItem {
  id: string;
  title: Bilingual;
  text: Bilingual;
  /** Related page; its label comes from the `nav.<navKey>` i18n key. */
  href: AppPath;
  navKey: string;
  /** Accent colour of the card (hex). */
  accent: string;
  /** Original inline SVG, decorative (`aria-hidden`). */
  Illustration: (props: IllustrationProps) => ReactElement;
}

/** Default section heading (task 5.2 may pass its own i18n text instead). */
export const SHOWCASE_HEADING: Bilingual = {
  es: "Inteligencia energética sin límites",
  en: "Energy intelligence without limits",
};

export const SHOWCASE_DESCRIPTION: Bilingual = {
  es: "Seis ámbitos donde ENERGIAVIVA AI mide, explica y propone ahorro.",
  en: "Six fields where ENERGIAVIVA AI measures, explains and proposes savings.",
};

/** UI strings of the carousel. `{n}`/`{total}` are filled in by the component. */
export const SHOWCASE_UI = {
  prev: { es: "Tarjeta anterior", en: "Previous card" },
  next: { es: "Tarjeta siguiente", en: "Next card" },
  carousel: { es: "carrusel", en: "carousel" },
  slide: { es: "tarjeta", en: "card" },
  position: { es: "{n} / {total}", en: "{n} / {total}" },
  open: { es: "Abrir {feature}", en: "Open {feature}" },
  focusHint: { es: "Pulsa para enfocar", en: "Press to focus" },
  hint: {
    es: "Arrastra, usa las flechas o pulsa una tarjeta. Pulsa de nuevo para abrirla.",
    en: "Drag, use the arrow keys or press a card. Press it again to open it.",
  },
  listHint: {
    es: "Desliza horizontalmente o usa las flechas.",
    en: "Swipe sideways or use the arrows.",
  },
} as const satisfies Record<string, Bilingual>;

// ============================================================================
// Illustrations (viewBox 0 0 240 140)
// ============================================================================

const SVG_PROPS = {
  viewBox: "0 0 240 140",
  fill: "none",
  "aria-hidden": true,
  focusable: false,
} as const;

/** Faint engineering grid behind every illustration. */
function Grid({ color }: { color: string }) {
  const lines: ReactElement[] = [];
  for (let x = 20; x < 240; x += 20) {
    lines.push(<line key={`x${x}`} x1={x} y1={0} x2={x} y2={140} />);
  }
  for (let y = 20; y < 140; y += 20) {
    lines.push(<line key={`y${y}`} x1={0} y1={y} x2={240} y2={y} />);
  }
  return (
    <g stroke={color} strokeOpacity={0.09} strokeWidth={1}>
      {lines}
    </g>
  );
}

function MotorIllustration({ className }: IllustrationProps) {
  const c = "#34d399";
  const p = "#2aa6bd";
  return (
    <svg {...SVG_PROPS} className={className}>
      <Grid color={c} />
      {/* magnetic flux arcs */}
      <g stroke={p} strokeOpacity={0.45} strokeWidth={1.5} strokeDasharray="4 5">
        <path d="M40 30 C 70 8, 130 8, 160 30" />
        <path d="M40 112 C 70 134, 130 134, 160 112" />
      </g>
      {/* base and feet */}
      <path d="M48 112 h108 M56 112 v10 h20 v-10 M128 112 v10 h20 v-10" stroke={c} strokeOpacity={0.7} strokeWidth={2} />
      {/* finned housing */}
      <rect x={46} y={42} width={112} height={66} rx={14} fill={c} fillOpacity={0.08} stroke={c} strokeWidth={2.5} />
      <g stroke={c} strokeOpacity={0.55} strokeWidth={2}>
        {[64, 78, 92, 106, 120, 134].map((x) => (
          <line key={x} x1={x} y1={50} x2={x} y2={100} />
        ))}
      </g>
      {/* terminal box */}
      <rect x={84} y={26} width={36} height={16} rx={3} fill={p} fillOpacity={0.15} stroke={p} strokeWidth={2} />
      {/* end shield + shaft */}
      <rect x={158} y={56} width={14} height={38} rx={4} stroke={p} strokeWidth={2} />
      <rect x={172} y={70} width={34} height={10} rx={3} fill={p} fillOpacity={0.35} stroke={p} strokeWidth={1.5} />
      <line x1={196} y1={70} x2={196} y2={80} stroke="#0b1412" strokeWidth={2} />
      {/* rotation arrow */}
      <path d="M214 60 a 16 16 0 0 1 0 30" stroke={c} strokeWidth={2} strokeLinecap="round" />
      <path d="M214 90 l -6 -2 m 6 2 l -1 -6" stroke={c} strokeWidth={2} strokeLinecap="round" />
      {/* kW plate */}
      <rect x={20} y={62} width={22} height={26} rx={3} stroke={c} strokeOpacity={0.7} strokeWidth={1.5} />
      <text x={31} y={79} textAnchor="middle" fontSize={9} fontWeight={700} fill={c}>
        kW
      </text>
    </svg>
  );
}

function PumpIllustration({ className }: IllustrationProps) {
  const c = "#2dd4bf";
  const p = "#38bdf8";
  return (
    <svg {...SVG_PROPS} className={className}>
      <Grid color={c} />
      {/* suction pipe */}
      <path d="M12 86 h58" stroke={p} strokeWidth={12} strokeOpacity={0.18} strokeLinecap="round" />
      <path d="M12 80 h58 M12 92 h58" stroke={p} strokeWidth={2} />
      {/* volute (spiral casing) */}
      <circle cx={120} cy={86} r={46} fill={c} fillOpacity={0.07} />
      <path
        d="M166 86 A 46 46 0 1 1 120 40 H 154 V 36 M166 36 V 86"
        stroke={c}
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      {/* discharge pipe */}
      <path d="M160 36 v -22 h 64" stroke={p} strokeWidth={12} strokeOpacity={0.18} strokeLinecap="round" />
      <path d="M154 36 v -28 h 70 M166 36 v -16 h 58" stroke={p} strokeWidth={2} />
      {/* impeller */}
      <circle cx={120} cy={86} r={26} stroke={c} strokeOpacity={0.6} strokeWidth={1.5} />
      <g stroke={c} strokeWidth={2.5} strokeLinecap="round">
        {[0, 60, 120, 180, 240, 300].map((a) => (
          <path key={a} d="M120 86 q 10 -6 14 -22" transform={`rotate(${a} 120 86)`} />
        ))}
      </g>
      <circle cx={120} cy={86} r={5} fill={c} />
      {/* flow arrows */}
      <g stroke={p} strokeWidth={2} strokeLinecap="round">
        <path d="M24 86 h18 m -6 -5 l 6 5 l -6 5" />
        <path d="M196 14 h18 m -6 -5 l 6 5 l -6 5" />
      </g>
      {/* head (H) marker */}
      <g stroke={c} strokeOpacity={0.55} strokeWidth={1.2} strokeDasharray="3 3">
        <line x1={232} y1={14} x2={232} y2={128} />
      </g>
      <text x={224} y={74} textAnchor="end" fontSize={10} fontWeight={700} fill={c}>
        H
      </text>
    </svg>
  );
}

function CompressorIllustration({ className }: IllustrationProps) {
  const c = "#34d399";
  const p = "#22b8cf";
  return (
    <svg {...SVG_PROPS} className={className}>
      <Grid color={c} />
      {/* receiver tank */}
      <rect x={30} y={70} width={150} height={48} rx={24} fill={p} fillOpacity={0.08} stroke={p} strokeWidth={2.5} />
      <path d="M60 70 v48 M150 70 v48" stroke={p} strokeOpacity={0.4} strokeWidth={1.5} />
      {/* legs */}
      <path d="M58 118 v12 M152 118 v12 M48 130 h20 M142 130 h20" stroke={p} strokeOpacity={0.7} strokeWidth={2} />
      {/* compressor head with cooling fins */}
      <rect x={70} y={28} width={60} height={34} rx={6} fill={c} fillOpacity={0.08} stroke={c} strokeWidth={2.5} />
      <g stroke={c} strokeOpacity={0.55} strokeWidth={2}>
        {[36, 44, 52].map((y) => (
          <line key={y} x1={64} y1={y} x2={136} y2={y} />
        ))}
      </g>
      <path d="M100 62 v8" stroke={c} strokeWidth={3} />
      {/* pressure gauge */}
      <circle cx={204} cy={50} r={22} stroke={c} strokeWidth={2.5} />
      <path d="M188 58 a 18 18 0 0 1 32 0" stroke={c} strokeOpacity={0.4} strokeWidth={4} />
      <line x1={204} y1={50} x2={216} y2={38} stroke={c} strokeWidth={2.5} strokeLinecap="round" />
      <circle cx={204} cy={50} r={3} fill={c} />
      <path d="M204 72 v14 h-24" stroke={p} strokeWidth={2} />
      {/* air leak / pressure waves */}
      <g stroke={p} strokeOpacity={0.6} strokeWidth={1.5} strokeLinecap="round">
        <path d="M14 84 q -6 10 0 20" />
        <path d="M6 80 q -8 14 0 28" strokeOpacity={0.35} />
      </g>
      <text x={204} y={98} textAnchor="middle" fontSize={9} fontWeight={700} fill={c}>
        bar
      </text>
    </svg>
  );
}

function RenewablesIllustration({ className }: IllustrationProps) {
  const c = "#34d399";
  const p = "#facc15";
  return (
    <svg {...SVG_PROPS} className={className}>
      <Grid color={c} />
      {/* sun */}
      <circle cx={50} cy={36} r={14} fill={p} fillOpacity={0.2} stroke={p} strokeWidth={2} />
      <g stroke={p} strokeOpacity={0.75} strokeWidth={2} strokeLinecap="round">
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
          <line key={a} x1={50} y1={14} x2={50} y2={8} transform={`rotate(${a} 50 36)`} />
        ))}
      </g>
      {/* solar panel */}
      <path d="M22 118 L 44 80 H 132 L 110 118 Z" fill="#2aa6bd" fillOpacity={0.12} stroke="#2aa6bd" strokeWidth={2.5} strokeLinejoin="round" />
      <g stroke="#2aa6bd" strokeOpacity={0.6} strokeWidth={1.2}>
        <path d="M66 80 L 44 118 M88 80 L 66 118 M110 80 L 88 118" />
        <path d="M33 99 H 121" />
      </g>
      <path d="M66 118 v14 M88 118 v14" stroke="#2aa6bd" strokeWidth={2} />
      {/* wind turbine */}
      <path d="M186 132 L 190 54 L 194 132 Z" fill={c} fillOpacity={0.15} stroke={c} strokeWidth={2} strokeLinejoin="round" />
      <g stroke={c} strokeWidth={3} strokeLinecap="round">
        {[0, 120, 240].map((a) => (
          <path key={a} d="M190 50 L 190 14" transform={`rotate(${a + 15} 190 50)`} />
        ))}
      </g>
      <circle cx={190} cy={50} r={5} fill={c} />
      {/* energy flow */}
      <path d="M134 108 C 150 108, 160 120, 182 120" stroke={c} strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="4 4" />
      <path d="M126 16 l -8 14 h 8 l -6 12" stroke={p} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ResidentialIllustration({ className }: IllustrationProps) {
  const c = "#34d399";
  const p = "#2aa6bd";
  return (
    <svg {...SVG_PROPS} className={className}>
      <Grid color={c} />
      {/* house */}
      <path d="M30 70 L 90 24 L 150 70" stroke={c} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      <rect x={42} y={66} width={96} height={62} fill={c} fillOpacity={0.07} stroke={c} strokeWidth={2.5} />
      <rect x={56} y={80} width={26} height={22} rx={2} stroke={p} strokeWidth={2} />
      <path d="M69 80 v22 M56 91 h26" stroke={p} strokeOpacity={0.6} strokeWidth={1.2} />
      <rect x={98} y={92} width={24} height={36} rx={2} stroke={c} strokeOpacity={0.8} strokeWidth={2} />
      <circle cx={117} cy={110} r={1.8} fill={c} />
      {/* leaf on the roof */}
      <path d="M90 50 C 80 40, 84 30, 100 30 C 100 44, 96 50, 90 50 Z M90 50 L 98 34" stroke={c} strokeWidth={1.8} fill={c} fillOpacity={0.2} strokeLinejoin="round" />
      {/* smart meter with consumption bars */}
      <rect x={168} y={34} width={54} height={74} rx={8} fill={p} fillOpacity={0.08} stroke={p} strokeWidth={2.5} />
      <g fill={c}>
        <rect x={178} y={80} width={8} height={18} rx={1.5} fillOpacity={0.9} />
        <rect x={190} y={70} width={8} height={28} rx={1.5} fillOpacity={0.7} />
        <rect x={202} y={86} width={8} height={12} rx={1.5} fillOpacity={0.5} />
      </g>
      <path d="M178 54 h34" stroke={p} strokeOpacity={0.6} strokeWidth={6} strokeLinecap="round" />
      {/* link house -> meter */}
      <path d="M138 100 C 152 100, 152 72, 168 72" stroke={p} strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="4 4" />
    </svg>
  );
}

function AiIllustration({ className }: IllustrationProps) {
  const c = "#34d399";
  const p = "#2aa6bd";
  const left: [number, number][] = [
    [30, 34],
    [30, 70],
    [30, 106],
  ];
  const right: [number, number][] = [
    [210, 34],
    [210, 70],
    [210, 106],
  ];
  const hidden: [number, number][] = [
    [72, 22],
    [72, 118],
    [168, 22],
    [168, 118],
  ];
  const edges: [number, number, number, number][] = [];
  for (const [x1, y1] of left) for (const [x2, y2] of hidden.slice(0, 2)) edges.push([x1, y1, x2, y2]);
  for (const [x1, y1] of hidden.slice(2)) for (const [x2, y2] of right) edges.push([x1, y1, x2, y2]);
  for (const [x1, y1] of hidden) edges.push([x1, y1, 120, 70]);
  for (const [x1, y1] of left) edges.push([x1, y1, 96, 70]);
  for (const [x2, y2] of right) edges.push([144, 70, x2, y2]);
  return (
    <svg {...SVG_PROPS} className={className}>
      <Grid color={c} />
      <g stroke={p} strokeOpacity={0.45} strokeWidth={1.2}>
        {edges.map(([x1, y1, x2, y2], i) => (
          <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
        ))}
      </g>
      {/* chip with pins */}
      <g stroke={c} strokeOpacity={0.7} strokeWidth={2} strokeLinecap="round">
        {[56, 70, 84].map((y) => (
          <path key={`l${y}`} d={`M92 ${y} h-6 M148 ${y} h6`} />
        ))}
        {[106, 120, 134].map((x) => (
          <path key={`t${x}`} d={`M${x} 42 v-6 M${x} 98 v6`} />
        ))}
      </g>
      <rect x={96} y={46} width={48} height={48} rx={8} fill={c} fillOpacity={0.1} stroke={c} strokeWidth={2.5} />
      <path d="M124 54 L 110 74 H 122 L 116 88 L 132 66 H 120 Z" fill={c} fillOpacity={0.85} strokeLinejoin="round" />
      {[...left, ...right, ...hidden].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={5} fill="#0b1412" stroke={c} strokeWidth={2} />
      ))}
    </svg>
  );
}

// ============================================================================
// Items
// ============================================================================

export const SHOWCASE_ITEMS: readonly ShowcaseItem[] = [
  {
    id: "motors",
    title: { es: "Motores eléctricos industriales", en: "Industrial electric motors" },
    text: {
      es: "Carga, rendimiento y horas de uso de cada motor para detectar sobredimensionado y pérdidas.",
      en: "Load, efficiency and running hours of every motor to spot oversizing and losses.",
    },
    href: "/equipment",
    navKey: "equipment",
    accent: "#34d399",
    Illustration: MotorIllustration,
  },
  {
    id: "pumps",
    title: { es: "Sistemas de bombeo", en: "Pumping systems" },
    text: {
      es: "Leyes de afinidad y variadores: simula cuánto ahorra ajustar caudal y velocidad.",
      en: "Affinity laws and drives: simulate how much adjusting flow and speed saves.",
    },
    href: "/simulation",
    navKey: "simulation",
    accent: "#2dd4bf",
    Illustration: PumpIllustration,
  },
  {
    id: "compressors",
    title: { es: "Compresores industriales", en: "Industrial compressors" },
    text: {
      es: "Presión, fugas y ciclos de carga: el optimizador busca el punto de trabajo más eficiente.",
      en: "Pressure, leaks and load cycles: the optimizer looks for the most efficient set point.",
    },
    href: "/optimizer",
    navKey: "optimizer",
    accent: "#22b8cf",
    Illustration: CompressorIllustration,
  },
  {
    id: "renewables",
    title: { es: "Energías renovables", en: "Renewable energy" },
    text: {
      es: "Solar y eólica junto al consumo real, con recomendaciones priorizadas por impacto.",
      en: "Solar and wind next to real consumption, with recommendations ranked by impact.",
    },
    href: "/recommendations",
    navKey: "recommendations",
    accent: "#facc15",
    Illustration: RenewablesIllustration,
  },
  {
    id: "residential",
    title: { es: "Eficiencia energética residencial", en: "Residential energy efficiency" },
    text: {
      es: "Lecturas del hogar convertidas en hábitos, picos y consumos evitables.",
      en: "Home readings turned into habits, peaks and avoidable consumption.",
    },
    href: "/readings",
    navKey: "readings",
    accent: "#2aa6bd",
    Illustration: ResidentialIllustration,
  },
  {
    id: "ai",
    title: { es: "IA aplicada a la energía", en: "AI applied to energy" },
    text: {
      es: "Detección de anomalías y hallazgos explicables sobre tus propios datos.",
      en: "Anomaly detection and explainable findings on your own data.",
    },
    href: "/discovery",
    navKey: "discovery",
    accent: "#6ee7b7",
    Illustration: AiIllustration,
  },
];
