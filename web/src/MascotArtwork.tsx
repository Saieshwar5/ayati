import type { MascotId } from "./mascots";

interface MascotArtworkProps {
  kind: MascotId;
  unhappy: boolean;
}

export function MascotArtwork({ kind, unhappy }: MascotArtworkProps) {
  switch (kind) {
    case "luma": return <Luma unhappy={unhappy} />;
    case "mori": return <Mori unhappy={unhappy} />;
    case "mimo": return <Mimo unhappy={unhappy} />;
    case "nox": return <Nox unhappy={unhappy} />;
  }
}

function Eyes({ left = 72, right = 108, y = 91, wide = false }) {
  const radiusX = wide ? 13 : 11;
  return (
    <g className="mascot-eyes">
      <ellipse className="mascot-eye-white" cx={left} cy={y} rx={radiusX} ry="14" />
      <ellipse className="mascot-eye-white" cx={right} cy={y} rx={radiusX} ry="14" />
      <circle className="mascot-pupil" cx={left} cy={y + 1} r="5" />
      <circle className="mascot-pupil" cx={right} cy={y + 1} r="5" />
      <circle className="mascot-eye-light" cx={left - 2} cy={y - 2} r="1.8" />
      <circle className="mascot-eye-light" cx={right - 2} cy={y - 2} r="1.8" />
    </g>
  );
}

function Mouth({ unhappy, y = 113 }: { unhappy: boolean; y?: number }) {
  return (
    <path
      className="mascot-mouth"
      d={unhappy ? `M81 ${y + 3}c5-5 13-5 18 0` : `M80 ${y}c6 7 14 7 20 0`}
    />
  );
}

function Luma({ unhappy }: { unhappy: boolean }) {
  return (
    <svg className="mascot-art mascot-art-luma" viewBox="0 0 180 180" aria-hidden="true">
      <circle className="mascot-aura" cx="90" cy="89" r="76" />
      <g className="mascot-particles">
        <circle cx="35" cy="58" r="4" /><circle cx="142" cy="72" r="3" />
        <path d="m137 37 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" />
      </g>
      <g className="mascot-creature luma-creature">
        <path className="luma-cape" d="M45 91c-18 13-19 36-7 53 12-9 24-11 36-7l6-32Z" />
        <path className="luma-cape" d="M135 91c18 13 19 36 7 53-12-9-24-11-36-7l-6-32Z" />
        <path className="luma-flame" d="M91 17c10 22 35 37 34 70-1 39-17 64-35 64s-36-25-36-58c0-22 12-34 21-48 3 13 10 14 16 5 7-10 4-23 0-33Z" />
        <path className="luma-core" d="M89 48c7 18 24 29 20 54-3 22-11 35-20 35-12 0-23-16-22-36 1-15 8-24 14-34 2 8 6 10 10 5 5-7 2-17-2-24Z" />
        <Eyes y={91} />
        <circle className="mascot-cheek" cx="57" cy="110" r="5" />
        <circle className="mascot-cheek" cx="123" cy="110" r="5" />
        <Mouth unhappy={unhappy} y={113} />
        <path className="mascot-arm" d="M58 119c-9 5-13 10-15 18" />
        <path className="mascot-arm" d="M122 119c9 5 13 10 15 18" />
      </g>
    </svg>
  );
}

function Mori({ unhappy }: { unhappy: boolean }) {
  return (
    <svg className="mascot-art mascot-art-mori" viewBox="0 0 180 180" aria-hidden="true">
      <circle className="mascot-aura" cx="90" cy="89" r="76" />
      <g className="mascot-particles mori-seeds">
        <circle cx="32" cy="112" r="3" /><circle cx="148" cy="103" r="4" />
        <path d="M145 45c8-8 12 1 3 7-9-1-10-4-3-7Z" />
      </g>
      <g className="mascot-creature mori-creature">
        <path className="mori-stem" d="M90 52C87 39 90 29 97 20" />
        <g className="mori-leaves">
          <path d="M94 30c10-19 29-17 36-8-6 14-23 19-36 8Z" />
          <path d="M88 39C78 20 60 22 53 32c8 13 23 16 35 7Z" />
          <path className="mori-vein" d="M96 29c9-3 17-5 25-5M86 38c-8-4-16-6-24-6" />
        </g>
        <path className="mori-body" d="M49 83c4-30 20-45 41-45s37 15 41 45l10 35c5 21-14 38-51 38s-56-17-51-38Z" />
        <path className="mori-belly" d="M57 121c11 14 55 18 66-1 3 20-10 32-33 32s-38-11-33-31Z" />
        <Eyes y={94} />
        <circle className="mascot-cheek" cx="58" cy="113" r="5" />
        <circle className="mascot-cheek" cx="122" cy="113" r="5" />
        <Mouth unhappy={unhappy} y={116} />
        <path className="mascot-arm" d="M52 115c-9 3-15 10-17 17" />
        <path className="mascot-arm" d="M128 115c9 3 15 10 17 17" />
        <path className="mori-foot" d="M64 151c-6 5-12 7-19 5M116 151c6 5 12 7 19 5" />
      </g>
    </svg>
  );
}

function Mimo({ unhappy }: { unhappy: boolean }) {
  return (
    <svg className="mascot-art mascot-art-mimo" viewBox="0 0 180 180" aria-hidden="true">
      <circle className="mascot-aura" cx="90" cy="89" r="76" />
      <g className="mascot-particles mimo-drops">
        <circle cx="34" cy="54" r="5" /><circle cx="148" cy="61" r="3" />
        <circle cx="143" cy="130" r="5" />
      </g>
      <g className="mascot-creature mimo-creature">
        <path className="mimo-blob" d="M86 21c17 22 45 31 41 64 18 8 22 31 7 45-8 8-18 8-27 9-8 17-35 19-45 3-15 6-34-4-34-22 0-13 8-21 18-27-5-21 10-37 27-43 10-4 13-17 13-29Z" />
        <path className="mimo-shine" d="M66 49c8-8 17-10 22-8" />
        <path className="mimo-scarf" d="M49 120c19 7 56 8 82-3l4 13c-28 13-66 13-90 2Z" />
        <Eyes left={70} right={106} y={91} wide />
        <Mouth unhappy={unhappy} y={112} />
        <path className="mimo-arm mimo-arm-left" d="M44 115c-19 2-25 16-18 27 9 11 22 2 26-8" />
        <path className="mimo-arm mimo-arm-right" d="M130 110c18-6 27 3 24 15-3 11-15 13-23 7" />
      </g>
    </svg>
  );
}

function Nox({ unhappy }: { unhappy: boolean }) {
  return (
    <svg className="mascot-art mascot-art-nox" viewBox="0 0 180 180" aria-hidden="true">
      <circle className="mascot-aura" cx="90" cy="89" r="76" />
      <g className="mascot-particles nox-dust">
        <circle cx="30" cy="57" r="3" /><circle cx="149" cy="49" r="4" />
        <path d="m143 127 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" />
      </g>
      <g className="mascot-creature nox-creature">
        <g className="nox-wing nox-wing-left">
          <path d="M79 72C57 42 24 43 18 61c-6 20 15 45 58 55Z" />
          <path className="nox-wing-line" d="M70 78C52 66 39 60 25 60M68 91C48 87 35 88 24 93" />
        </g>
        <g className="nox-wing nox-wing-right">
          <path d="M101 72c22-30 55-29 61-11 6 20-15 45-58 55Z" />
          <path className="nox-wing-line" d="M110 78c18-12 31-18 45-18M112 91c20-4 33-3 44 2" />
        </g>
        <path className="nox-body" d="M66 102c0-24 10-38 24-38s24 14 24 38l8 37c-13 14-51 14-64 0Z" />
        <path className="nox-head" d="M57 76c0-25 15-43 33-43s33 18 33 43c0 23-13 39-33 39S57 99 57 76Z" />
        <path className="nox-feeler" d="M80 42C69 29 66 21 68 14M100 42c11-13 14-21 12-28" />
        <path className="nox-feather" d="m68 15-9-6 7 11-11-2 12 7M112 15l9-6-7 11 11-2-12 7" />
        <Eyes left={74} right={106} y={78} wide />
        <circle className="mascot-cheek" cx="57" cy="99" r="5" />
        <circle className="mascot-cheek" cx="123" cy="99" r="5" />
        <Mouth unhappy={unhappy} y={101} />
        <path className="nox-page" d="M70 128c8-5 15-4 20 1 5-5 12-6 20-1l-3 18c-7-3-12-2-17 2-5-4-10-5-17-2Z" />
      </g>
    </svg>
  );
}
