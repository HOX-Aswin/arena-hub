import type { ReactNode } from 'react';

type FlagLayout =
  | { kind: 'h3'; colors: [string, string, string]; emblem?: 'star' | 'sun' | 'eagle' | 'crest' | 'circle' }
  | { kind: 'v3'; colors: [string, string, string]; emblem?: 'maple' | 'eagle' | 'crest' | 'star' }
  | { kind: 'h2'; colors: [string, string]; emblem?: 'circle' | 'crest' }
  | { kind: 'v2'; colors: [string, string]; emblem?: 'crescent' | 'crest' }
  | { kind: 'nordic'; bg: string; cross: string; inner?: string }
  | { kind: 'cross'; bg: string; cross: string; square?: boolean }
  | { kind: 'saltire'; bg: string; cross: string; cantons?: boolean }
  | { kind: 'disc'; bg: string; disc: string; offset?: number }
  | { kind: 'chevron'; stripes: string[]; triangle: string; star?: string }
  | { kind: 'canton'; stripeA: string; stripeB: string; stripes: number; canton: string; emblem: 'star' | 'sun' | 'crescent' | 'cross' }
  | { kind: 'diamond'; bg: string; diamond: string; disc: string }
  | { kind: 'special'; id: string };

const FLAG_SPECS: Record<string, FlagLayout> = {
  // Europe
  GB: { kind: 'special', id: 'GB' },
  FR: { kind: 'v3', colors: ['#0055a4', '#ffffff', '#ef4135'] },
  DE: { kind: 'h3', colors: ['#111827', '#dd0000', '#ffce00'] },
  IT: { kind: 'v3', colors: ['#009246', '#ffffff', '#ce2b37'] },
  ES: { kind: 'special', id: 'ES' },
  PT: { kind: 'v2', colors: ['#046a38', '#da291c'], emblem: 'crest' },
  NL: { kind: 'h3', colors: ['#ae1c28', '#ffffff', '#21468b'] },
  BE: { kind: 'v3', colors: ['#111827', '#fae042', '#ed2939'] },
  CH: { kind: 'cross', bg: '#da291c', cross: '#ffffff', square: true },
  AT: { kind: 'h3', colors: ['#ed2939', '#ffffff', '#ed2939'] },
  SE: { kind: 'nordic', bg: '#006aa7', cross: '#fecc00' },
  NO: { kind: 'nordic', bg: '#ba0c2f', cross: '#ffffff', inner: '#00205b' },
  DK: { kind: 'nordic', bg: '#c8102e', cross: '#ffffff' },
  FI: { kind: 'nordic', bg: '#ffffff', cross: '#003580' },
  IS: { kind: 'nordic', bg: '#02529c', cross: '#ffffff', inner: '#dc1e35' },
  IE: { kind: 'v3', colors: ['#169b62', '#ffffff', '#ff883e'] },
  PL: { kind: 'h2', colors: ['#ffffff', '#dc143c'] },
  CZ: { kind: 'chevron', stripes: ['#ffffff', '#d7141a'], triangle: '#11457e' },
  SK: { kind: 'h3', colors: ['#ffffff', '#0b4ea2', '#ee1c25'], emblem: 'crest' },
  HU: { kind: 'h3', colors: ['#cd2a3e', '#ffffff', '#436f4d'] },
  RO: { kind: 'v3', colors: ['#002b7f', '#fcd116', '#ce1126'] },
  BG: { kind: 'h3', colors: ['#ffffff', '#00966e', '#d62612'] },
  GR: { kind: 'canton', stripeA: '#0d5eaf', stripeB: '#ffffff', stripes: 9, canton: '#0d5eaf', emblem: 'cross' },
  UA: { kind: 'h2', colors: ['#0057b7', '#ffd700'] },
  RU: { kind: 'h3', colors: ['#ffffff', '#0039a6', '#d52b1e'] },
  TR: { kind: 'special', id: 'TR' },
  HR: { kind: 'h3', colors: ['#ff0000', '#ffffff', '#171796'], emblem: 'crest' },
  RS: { kind: 'h3', colors: ['#c6363c', '#0c4076', '#ffffff'], emblem: 'crest' },
  SI: { kind: 'h3', colors: ['#ffffff', '#005da4', '#ed1c24'], emblem: 'crest' },
  EE: { kind: 'h3', colors: ['#0072ce', '#111827', '#ffffff'] },
  LV: { kind: 'special', id: 'LV' },
  LT: { kind: 'h3', colors: ['#fdb913', '#006a44', '#c1272d'] },
  LU: { kind: 'h3', colors: ['#ea141d', '#ffffff', '#51adff'] },
  AL: { kind: 'h2', colors: ['#e41e20', '#e41e20'], emblem: 'crest' },

  // Asia
  JP: { kind: 'disc', bg: '#ffffff', disc: '#bc002d' },
  KR: { kind: 'special', id: 'KR' },
  CN: { kind: 'special', id: 'CN' },
  IN: { kind: 'h3', colors: ['#ff9933', '#ffffff', '#138808'], emblem: 'circle' },
  ID: { kind: 'h2', colors: ['#ce1126', '#ffffff'] },
  TH: { kind: 'special', id: 'TH' },
  VN: { kind: 'special', id: 'VN' },
  PH: { kind: 'chevron', stripes: ['#0038a8', '#ce1126'], triangle: '#ffffff', star: '#fcd116' },
  MY: { kind: 'canton', stripeA: '#cc0001', stripeB: '#ffffff', stripes: 14, canton: '#010066', emblem: 'crescent' },
  SG: { kind: 'h2', colors: ['#ef3340', '#ffffff'], emblem: 'crescent' as never },
  PK: { kind: 'v2', colors: ['#ffffff', '#01411c'], emblem: 'crescent' },
  BD: { kind: 'disc', bg: '#006a4e', disc: '#f42a41', offset: -6 },
  LK: { kind: 'v2', colors: ['#00534e', '#8d153a'], emblem: 'crest' },
  NP: { kind: 'special', id: 'NP' },
  SA: { kind: 'h2', colors: ['#006c35', '#006c35'], emblem: 'crest' },
  AE: { kind: 'special', id: 'AE' },
  QA: { kind: 'special', id: 'QA' },
  IL: { kind: 'special', id: 'IL' },
  JO: { kind: 'chevron', stripes: ['#111827', '#ffffff', '#007a3d'], triangle: '#ce1126', star: '#ffffff' },
  IQ: { kind: 'h3', colors: ['#ce1126', '#ffffff', '#111827'], emblem: 'star' },
  IR: { kind: 'h3', colors: ['#239f40', '#ffffff', '#da0000'], emblem: 'crest' },
  KZ: { kind: 'disc', bg: '#00afca', disc: '#fec50c' },
  UZ: { kind: 'h3', colors: ['#0099b5', '#ffffff', '#1eb53a'] },
  MN: { kind: 'v3', colors: ['#da2032', '#0066b3', '#da2032'], emblem: 'star' },
  MM: { kind: 'h3', colors: ['#fecb00', '#34b233', '#ea2839'], emblem: 'star' },
  KH: { kind: 'h3', colors: ['#032ea1', '#e00025', '#032ea1'], emblem: 'crest' },
  LA: { kind: 'h3', colors: ['#ce1126', '#002868', '#ce1126'], emblem: 'circle' },
  KW: { kind: 'chevron', stripes: ['#007a3d', '#ffffff', '#ce1126'], triangle: '#111827' },
  OM: { kind: 'special', id: 'OM' },

  // Americas
  US: { kind: 'canton', stripeA: '#b22234', stripeB: '#ffffff', stripes: 13, canton: '#3c3b6e', emblem: 'star' },
  CA: { kind: 'v3', colors: ['#ff0000', '#ffffff', '#ff0000'], emblem: 'maple' },
  MX: { kind: 'v3', colors: ['#006847', '#ffffff', '#ce1126'], emblem: 'eagle' },
  BR: { kind: 'diamond', bg: '#009c3b', diamond: '#ffdf00', disc: '#002776' },
  AR: { kind: 'h3', colors: ['#74acdf', '#ffffff', '#74acdf'], emblem: 'sun' },
  CO: { kind: 'h3', colors: ['#fcd116', '#003893', '#ce1126'] },
  CL: { kind: 'canton', stripeA: '#ffffff', stripeB: '#d52b1e', stripes: 2, canton: '#0039a6', emblem: 'star' },
  PE: { kind: 'v3', colors: ['#d91023', '#ffffff', '#d91023'] },
  VE: { kind: 'h3', colors: ['#ffcc00', '#00247d', '#cf142b'], emblem: 'star' },
  CU: { kind: 'chevron', stripes: ['#002a8f', '#ffffff', '#002a8f', '#ffffff', '#002a8f'], triangle: '#cf142b', star: '#ffffff' },
  JM: { kind: 'saltire', bg: '#009b3a', cross: '#fed100', cantons: true },
  PA: { kind: 'special', id: 'PA' },
  CR: { kind: 'special', id: 'CR' },
  EC: { kind: 'h3', colors: ['#ffdd00', '#034ea2', '#ed1c24'], emblem: 'crest' },
  UY: { kind: 'canton', stripeA: '#ffffff', stripeB: '#0038a8', stripes: 9, canton: '#ffffff', emblem: 'sun' },
  PY: { kind: 'h3', colors: ['#d52b1e', '#ffffff', '#0038a3'], emblem: 'crest' },
  BO: { kind: 'h3', colors: ['#d52b1e', '#ffe000', '#007934'] },
  GT: { kind: 'v3', colors: ['#4997d0', '#ffffff', '#4997d0'], emblem: 'crest' },
  DO: { kind: 'special', id: 'DO' },
  BS: { kind: 'chevron', stripes: ['#00778b', '#ffc72c', '#00778b'], triangle: '#111827' },

  // Africa
  EG: { kind: 'h3', colors: ['#ce1126', '#ffffff', '#111827'], emblem: 'eagle' },
  MA: { kind: 'special', id: 'MA' },
  DZ: { kind: 'v2', colors: ['#006233', '#ffffff'], emblem: 'crescent' },
  TN: { kind: 'disc', bg: '#e70013', disc: '#ffffff' },
  NG: { kind: 'v3', colors: ['#008751', '#ffffff', '#008751'] },
  KE: { kind: 'h3', colors: ['#111827', '#bb0000', '#006600'], emblem: 'crest' },
  ZA: { kind: 'chevron', stripes: ['#e03c31', '#007749', '#001489'], triangle: '#111827', star: '#ffb81c' },
  ET: { kind: 'h3', colors: ['#078930', '#fcdd09', '#da121a'], emblem: 'star' },
  GH: { kind: 'h3', colors: ['#ce1126', '#fcd116', '#006b3f'], emblem: 'star' },
  TZ: { kind: 'special', id: 'TZ' },
  UG: { kind: 'h3', colors: ['#111827', '#fcdc04', '#d90000'], emblem: 'circle' },
  SN: { kind: 'v3', colors: ['#00853f', '#fdef42', '#e31b23'], emblem: 'star' },
  CM: { kind: 'v3', colors: ['#007a5e', '#ce1126', '#fcd116'], emblem: 'star' },
  CI: { kind: 'v3', colors: ['#f77f00', '#ffffff', '#009e60'] },
  AO: { kind: 'h2', colors: ['#cc092f', '#111827'], emblem: 'crest' },
  SD: { kind: 'chevron', stripes: ['#d21034', '#ffffff', '#111827'], triangle: '#007229' },
  RW: { kind: 'h3', colors: ['#00a1de', '#fad201', '#20603d'] },

  // Oceania
  AU: { kind: 'special', id: 'AU' },
  NZ: { kind: 'special', id: 'NZ' },
  FJ: { kind: 'canton', stripeA: '#68bfe5', stripeB: '#68bfe5', stripes: 1, canton: '#012169', emblem: 'cross' },
  PG: { kind: 'special', id: 'PG' },
  WS: { kind: 'canton', stripeA: '#ce1126', stripeB: '#ce1126', stripes: 1, canton: '#002b7f', emblem: 'star' },
};

function renderSpecial(id: string): ReactNode {
  switch (id) {
    case 'GB':
      return (
        <>
          <rect width="90" height="60" fill="#012169" />
          <path d="M0,0 L90,60 M90,0 L0,60" stroke="#ffffff" strokeWidth="12" />
          <path d="M0,0 L90,60 M90,0 L0,60" stroke="#c8102e" strokeWidth="6" />
          <path d="M45,0 V60 M0,30 H90" stroke="#ffffff" strokeWidth="18" />
          <path d="M45,0 V60 M0,30 H90" stroke="#c8102e" strokeWidth="10" />
        </>
      );
    case 'ES':
      return (
        <>
          <rect width="90" height="15" y="0" fill="#aa151b" />
          <rect width="90" height="30" y="15" fill="#f1bf00" />
          <rect width="90" height="15" y="45" fill="#aa151b" />
          <rect x="22" y="23" width="10" height="14" rx="2" fill="#aa151b" />
        </>
      );
    case 'TR':
      return (
        <>
          <rect width="90" height="60" fill="#e30a17" />
          <circle cx="37" cy="30" r="14" fill="#ffffff" />
          <circle cx="41" cy="30" r="11" fill="#e30a17" />
          <polygon points="56,30 62,32 58,27 58,33 62,28" fill="#ffffff" />
        </>
      );
    case 'LV':
      return (
        <>
          <rect width="90" height="24" y="0" fill="#9e3039" />
          <rect width="90" height="12" y="24" fill="#ffffff" />
          <rect width="90" height="24" y="36" fill="#9e3039" />
        </>
      );
    case 'KR':
      return (
        <>
          <rect width="90" height="60" fill="#ffffff" />
          <circle cx="45" cy="30" r="14" fill="#cd2e3a" />
          <path d="M31,30 A14,14 0 0,0 59,30 Z" fill="#0047a0" />
          <g stroke="#111827" strokeWidth="2.5">
            <line x1="14" y1="12" x2="24" y2="18" />
            <line x1="66" y1="18" x2="76" y2="12" />
            <line x1="14" y1="48" x2="24" y2="42" />
            <line x1="66" y1="42" x2="76" y2="48" />
          </g>
        </>
      );
    case 'CN':
      return (
        <>
          <rect width="90" height="60" fill="#de2910" />
          <circle cx="18" cy="18" r="6" fill="#ffde00" />
          <circle cx="30" cy="11" r="2" fill="#ffde00" />
          <circle cx="34" cy="17" r="2" fill="#ffde00" />
          <circle cx="34" cy="24" r="2" fill="#ffde00" />
          <circle cx="29" cy="29" r="2" fill="#ffde00" />
        </>
      );
    case 'TH':
      return (
        <>
          <rect width="90" height="10" y="0" fill="#a51931" />
          <rect width="90" height="10" y="10" fill="#f4f5f8" />
          <rect width="90" height="20" y="20" fill="#2d2a4a" />
          <rect width="90" height="10" y="40" fill="#f4f5f8" />
          <rect width="90" height="10" y="50" fill="#a51931" />
        </>
      );
    case 'VN':
      return (
        <>
          <rect width="90" height="60" fill="#da251d" />
          <polygon points="45,15 49,26 60,26 51,33 54,44 45,37 36,44 39,33 30,26 41,26" fill="#ffff00" />
        </>
      );
    case 'NP':
      return (
        <>
          <rect width="90" height="60" fill="#0f172a" />
          <polygon points="15,6 68,28 32,28 72,54 15,54" fill="#dc143c" stroke="#003893" strokeWidth="3" />
          <circle cx="31" cy="42" r="5" fill="#ffffff" />
          <circle cx="31" cy="20" r="4" fill="#ffffff" />
        </>
      );
    case 'AE':
      return (
        <>
          <rect width="66" height="20" x="24" y="0" fill="#00732f" />
          <rect width="66" height="20" x="24" y="20" fill="#ffffff" />
          <rect width="66" height="20" x="24" y="40" fill="#111827" />
          <rect width="24" height="60" x="0" y="0" fill="#ff0000" />
        </>
      );
    case 'QA':
      return (
        <>
          <rect width="90" height="60" fill="#8a1538" />
          <polygon points="0,0 26,0 34,6 26,12 34,18 26,24 34,30 26,36 34,42 26,48 34,54 26,60 0,60" fill="#ffffff" />
        </>
      );
    case 'IL':
      return (
        <>
          <rect width="90" height="60" fill="#ffffff" />
          <rect width="90" height="8" y="8" fill="#0038b8" />
          <rect width="90" height="8" y="44" fill="#0038b8" />
          <polygon points="45,20 54,36 36,36" fill="none" stroke="#0038b8" strokeWidth="2.5" />
          <polygon points="45,40 54,24 36,24" fill="none" stroke="#0038b8" strokeWidth="2.5" />
        </>
      );
    case 'OM':
      return (
        <>
          <rect width="65" height="20" x="25" y="0" fill="#ffffff" />
          <rect width="65" height="20" x="25" y="20" fill="#db161b" />
          <rect width="65" height="20" x="25" y="40" fill="#008000" />
          <rect width="25" height="60" x="0" y="0" fill="#db161b" />
        </>
      );
    case 'PA':
      return (
        <>
          <rect width="45" height="30" x="0" y="0" fill="#ffffff" />
          <rect width="45" height="30" x="45" y="0" fill="#d21034" />
          <rect width="45" height="30" x="0" y="30" fill="#005293" />
          <rect width="45" height="30" x="45" y="30" fill="#ffffff" />
          <circle cx="22.5" cy="15" r="5" fill="#005293" />
          <circle cx="67.5" cy="45" r="5" fill="#d21034" />
        </>
      );
    case 'CR':
      return (
        <>
          <rect width="90" height="10" y="0" fill="#002b7f" />
          <rect width="90" height="10" y="10" fill="#ffffff" />
          <rect width="90" height="20" y="20" fill="#ce1126" />
          <rect width="90" height="10" y="40" fill="#ffffff" />
          <rect width="90" height="10" y="50" fill="#002b7f" />
        </>
      );
    case 'DO':
      return (
        <>
          <rect width="45" height="30" x="0" y="0" fill="#002d62" />
          <rect width="45" height="30" x="45" y="0" fill="#ce1126" />
          <rect width="45" height="30" x="0" y="30" fill="#ce1126" />
          <rect width="45" height="30" x="45" y="30" fill="#002d62" />
          <rect width="12" height="60" x="39" y="0" fill="#ffffff" />
          <rect width="90" height="12" x="0" y="24" fill="#ffffff" />
        </>
      );
    case 'MA':
      return (
        <>
          <rect width="90" height="60" fill="#c1272d" />
          <polygon points="45,18 52,40 34,26 56,26 38,40" fill="none" stroke="#006233" strokeWidth="2.8" />
        </>
      );
    case 'TZ':
      return (
        <>
          <polygon points="0,0 90,0 0,60" fill="#1eb53a" />
          <polygon points="90,0 90,60 0,60" fill="#00a3dd" />
          <line x1="0" y1="60" x2="90" y2="0" stroke="#fcd116" strokeWidth="18" />
          <line x1="0" y1="60" x2="90" y2="0" stroke="#111827" strokeWidth="11" />
        </>
      );
    case 'AU':
      return (
        <>
          <rect width="90" height="60" fill="#012169" />
          <rect width="42" height="28" fill="#012169" />
          <path d="M0,0 L42,28 M42,0 L0,28" stroke="#ffffff" strokeWidth="5" />
          <path d="M21,0 V28 M0,14 H42" stroke="#ffffff" strokeWidth="8" />
          <path d="M21,0 V28 M0,14 H42" stroke="#e4002b" strokeWidth="4.5" />
          <circle cx="21" cy="44" r="4.5" fill="#ffffff" />
          <circle cx="68" cy="16" r="2.5" fill="#ffffff" />
          <circle cx="58" cy="28" r="2.5" fill="#ffffff" />
          <circle cx="76" cy="30" r="2.5" fill="#ffffff" />
          <circle cx="67" cy="45" r="2.5" fill="#ffffff" />
        </>
      );
    case 'NZ':
      return (
        <>
          <rect width="90" height="60" fill="#012169" />
          <rect width="42" height="28" fill="#012169" />
          <path d="M0,0 L42,28 M42,0 L0,28" stroke="#ffffff" strokeWidth="5" />
          <path d="M21,0 V28 M0,14 H42" stroke="#ffffff" strokeWidth="8" />
          <path d="M21,0 V28 M0,14 H42" stroke="#c8102e" strokeWidth="4.5" />
          <circle cx="68" cy="14" r="3" fill="#c8102e" stroke="#ffffff" strokeWidth="1" />
          <circle cx="58" cy="26" r="3" fill="#c8102e" stroke="#ffffff" strokeWidth="1" />
          <circle cx="77" cy="26" r="3" fill="#c8102e" stroke="#ffffff" strokeWidth="1" />
          <circle cx="68" cy="44" r="3.5" fill="#c8102e" stroke="#ffffff" strokeWidth="1" />
        </>
      );
    case 'PG':
      return (
        <>
          <polygon points="0,0 90,0 90,60" fill="#ce1126" />
          <polygon points="0,0 0,60 90,60" fill="#111827" />
          <circle cx="64" cy="22" r="7" fill="#fcd116" />
          <circle cx="24" cy="34" r="2.2" fill="#ffffff" />
          <circle cx="18" cy="42" r="2" fill="#ffffff" />
          <circle cx="30" cy="42" r="2" fill="#ffffff" />
          <circle cx="24" cy="50" r="2.4" fill="#ffffff" />
        </>
      );
    default:
      return <rect width="90" height="60" fill="#334155" />;
  }
}

export function FlagSvg({ isoCode, className = '' }: { isoCode: string; className?: string }) {
  const spec = FLAG_SPECS[isoCode.toUpperCase()];

  if (!spec) {
    return (
      <div
        className={`flex aspect-[3/2] items-center justify-center rounded-lg border border-slate-700 bg-slate-800 font-mono text-xl font-black text-white ${className}`}
      >
        {isoCode}
      </div>
    );
  }

  return (
    <svg
      viewBox="0 0 90 60"
      className={`aspect-[3/2] overflow-hidden rounded-xl border border-white/15 shadow-xl ${className}`}
      aria-label={`Flag ${isoCode}`}
    >
      {spec.kind === 'special' && renderSpecial(spec.id)}

      {spec.kind === 'h3' && (
        <>
          <rect width="90" height="20" y="0" fill={spec.colors[0]} />
          <rect width="90" height="20" y="20" fill={spec.colors[1]} />
          <rect width="90" height="20" y="40" fill={spec.colors[2]} />
          {spec.emblem === 'circle' && (
            <circle cx="45" cy="30" r="7" fill="none" stroke="#000080" strokeWidth="2.5" />
          )}
          {spec.emblem === 'sun' && <circle cx="45" cy="30" r="6" fill="#f59e0b" />}
          {spec.emblem === 'star' && (
            <polygon points="45,22 47.5,28 54,28 49,32 51,38 45,34 39,38 41,32 36,28 42.5,28" fill="#fbbf24" />
          )}
          {spec.emblem === 'eagle' && <circle cx="45" cy="30" r="5" fill="#b45309" />}
          {spec.emblem === 'crest' && (
            <rect x="40" y="24" width="10" height="12" rx="3" fill="#b91c1c" stroke="#fde047" strokeWidth="1.2" />
          )}
        </>
      )}

      {spec.kind === 'v3' && (
        <>
          <rect width="30" height="60" x="0" fill={spec.colors[0]} />
          <rect width="30" height="60" x="30" fill={spec.colors[1]} />
          <rect width="30" height="60" x="60" fill={spec.colors[2]} />
          {spec.emblem === 'maple' && (
            <polygon points="45,17 48,25 56,24 51,31 54,37 47,36 45,44 43,36 36,37 39,31 34,24 42,25" fill="#ff0000" />
          )}
          {spec.emblem === 'eagle' && <circle cx="45" cy="30" r="6.5" fill="#78350f" />}
          {spec.emblem === 'crest' && (
            <rect x="40" y="24" width="10" height="12" rx="2" fill="#0284c7" stroke="#facc15" strokeWidth="1.2" />
          )}
          {spec.emblem === 'star' && (
            <polygon points="45,22 47.5,28 54,28 49,32 51,38 45,34 39,38 41,32 36,28 42.5,28" fill="#facc15" />
          )}
        </>
      )}

      {spec.kind === 'h2' && (
        <>
          <rect width="90" height="30" y="0" fill={spec.colors[0]} />
          <rect width="90" height="30" y="30" fill={spec.colors[1]} />
          {isoCode === 'SG' && (
            <>
              <circle cx="22" cy="15" r="7.5" fill="#ffffff" />
              <circle cx="25" cy="15" r="6.2" fill="#ef3340" />
              <circle cx="31" cy="12" r="1.5" fill="#ffffff" />
              <circle cx="34" cy="16" r="1.5" fill="#ffffff" />
              <circle cx="29" cy="19" r="1.5" fill="#ffffff" />
            </>
          )}
          {spec.emblem === 'crest' && isoCode !== 'SG' && (
            <circle cx="45" cy="30" r="7" fill="#facc15" />
          )}
        </>
      )}

      {spec.kind === 'v2' && (
        <>
          <rect width="28" height="60" x="0" fill={spec.colors[0]} />
          <rect width="62" height="60" x="28" fill={spec.colors[1]} />
          {spec.emblem === 'crescent' && (
            <>
              <circle cx="56" cy="30" r="11" fill={isoCode === 'PK' ? '#ffffff' : '#d21034'} />
              <circle cx="59.5" cy="30" r="8.5" fill={spec.colors[1]} />
            </>
          )}
          {spec.emblem === 'crest' && <circle cx="32" cy="30" r="6" fill="#facc15" />}
        </>
      )}

      {spec.kind === 'nordic' && (
        <>
          <rect width="90" height="60" fill={spec.bg} />
          <rect width="12" height="60" x="26" fill={spec.cross} />
          <rect width="90" height="12" y="24" fill={spec.cross} />
          {spec.inner && (
            <>
              <rect width="6" height="60" x="29" fill={spec.inner} />
              <rect width="90" height="6" y="27" fill={spec.inner} />
            </>
          )}
        </>
      )}

      {spec.kind === 'cross' && (
        <>
          <rect width="90" height="60" fill={spec.bg} />
          <rect width="12" height="36" x="39" y="12" fill={spec.cross} />
          <rect width="36" height="12" x="27" y="24" fill={spec.cross} />
        </>
      )}

      {spec.kind === 'saltire' && (
        <>
          <rect width="90" height="60" fill={spec.bg} />
          {spec.cantons && (
            <>
              <polygon points="0,0 45,30 0,60" fill="#111827" />
              <polygon points="90,0 45,30 90,60" fill="#111827" />
            </>
          )}
          <path d="M0,0 L90,60 M90,0 L0,60" stroke={spec.cross} strokeWidth="10" />
        </>
      )}

      {spec.kind === 'disc' && (
        <>
          <rect width="90" height="60" fill={spec.bg} />
          <circle cx={45 + (spec.offset ?? 0)} cy="30" r="14" fill={spec.disc} />
        </>
      )}

      {spec.kind === 'diamond' && (
        <>
          <rect width="90" height="60" fill={spec.bg} />
          <polygon points="45,8 78,30 45,52 12,30" fill={spec.diamond} />
          <circle cx="45" cy="30" r="11" fill={spec.disc} />
        </>
      )}

      {spec.kind === 'chevron' && (
        <>
          {spec.stripes.map((col, idx) => (
            <rect
              key={idx}
              width="90"
              height={60 / spec.stripes.length}
              y={(idx * 60) / spec.stripes.length}
              fill={col}
            />
          ))}
          <polygon points="0,0 42,30 0,60" fill={spec.triangle} />
          {spec.star && <circle cx="15" cy="30" r="5" fill={spec.star} />}
        </>
      )}

      {spec.kind === 'canton' && (
        <>
          {Array.from({ length: spec.stripes }).map((_, idx) => (
            <rect
              key={idx}
              width="90"
              height={60 / spec.stripes + 0.3}
              y={(idx * 60) / spec.stripes}
              fill={idx % 2 === 0 ? spec.stripeA : spec.stripeB}
            />
          ))}
          <rect width="40" height="32" fill={spec.canton} />
          {spec.emblem === 'cross' && (
            <>
              <rect width="8" height="32" x="16" fill="#ffffff" />
              <rect width="40" height="8" y="12" fill="#ffffff" />
            </>
          )}
          {spec.emblem === 'sun' && <circle cx="20" cy="16" r="7" fill="#facc15" />}
          {spec.emblem === 'star' && (
            <polygon points="20,8 22.5,14 29,14 24,18 26,24 20,20 14,24 16,18 11,14 17.5,14" fill="#ffffff" />
          )}
          {spec.emblem === 'crescent' && (
            <>
              <circle cx="18" cy="16" r="7.5" fill="#ffcc00" />
              <circle cx="21" cy="16" r="6" fill={spec.canton} />
            </>
          )}
        </>
      )}
    </svg>
  );
}
