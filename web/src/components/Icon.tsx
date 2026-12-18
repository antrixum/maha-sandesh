import type { CSSProperties } from "react";

const PATHS = {
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  translate: "M4 5h8M8 3v2M10 5c-.7 3.5-3 6.3-6 8M6 9c1 1.8 2.6 3.2 4.5 4M13 21l4-9 4 9M14.5 18h5",
  help: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  login: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9c-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5",
  filter: "M4 5h16l-6 8v5l-4 2v-7z",
  pause: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM10 9v6M14 9v6",
  play: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM10 8.5v7l6-3.5z",
  bell: "M6 9a6 6 0 0 1 12 0c0 6 3 8 3 8H3s3-2 3-8M10 21h4",
  phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  msg: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
  file: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6",
  clock: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  arrow: "M5 12h14M13 6l6 6-6 6",
  arrowL: "M19 12H5M11 6l-6 6 6 6",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 10h8M8 14h5",
  target: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 12h.01",
  info: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v5M12 8h.01",
  check: "M5 12.5l4.5 4.5L19 7",
  user: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  tag: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
  building: "M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3",
  search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4",
  pin: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z",
  x: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  chevron: "M6 9l6 6 6-6",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  lock: "M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11",
  alert: "M12 3l10 18H2zM12 10v5M12 18h.01",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  users: "M9 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM2 21c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4.5a4 4 0 0 1 0 7M18 15.5c2.4.6 4 2.4 4 5.5",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3s-8-1.3-8-3s3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  refresh: "M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3l-5.5 2.9 1-6.2L3 9.6l6.2-.9z",
  chart: "M4 20V10M10 20V4M16 20v-7M2 20h20",
  globe: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z",
  back: "M19 12H5M11 18l-6-6 6-6",
  empty: "M4 7h16v13H4zM4 7l2-4h12l2 4M9 12h6",
  // The admin console draws these smaller and simpler than the portal.
  alertRound: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v6M12 16.5v.5",
  pauseBars: "M8 5v14M16 5v14",
  playPlain: "M7 4l13 8-13 8z",
};
export type IconName = keyof typeof PATHS;

export const ROLE_ICONS: Readonly<Record<string, string>> = {
  CITIZEN_PUBLIC: "M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  BUREAUCRACY_OFFICIALS: "M3 21h18M5 21v-9M10 21v-9M14 21v-9M19 21v-9M3 10l9-6 9 6z",
  CONSULTANTS_ADVISORY: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z",
  STUDENTS_EDUCATION: "M2 9l10-5 10 5-10 5zM6 11v5c3 2.5 9 2.5 12 0v-5M22 9v6",
  COMMERCIAL_VENDOR: "M3 8h18v12H3zM9 8V5h6v3M3 13h18",
  BANKING_FINANCE: "M2 7h20v10H2zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5zM6 12h.01M18 12h.01",
};

export const TOPIC_ICONS: Readonly<Record<string, string>> = {
  WELFARE_AND_SUBSIDY: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  FUND_SANCTION_AND_BUDGET: "M6 3h12M6 8h12M14 21L6 13h3c3.5 0 6-2 6-5s-2.5-5-6-5",
  INFRASTRUCTURE_PROJECT: "M5 20L9 4M19 20L15 4M12 5v2M12 11v2M12 17v2",
  RECRUITMENT_AND_VACANCY: "M10 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM3 21c0-4 3-6 7-6s7 2 7 6M19 8v6M16 11h6",
  TRANSFER_AND_POSTING: "M4 8h14l-4-4M20 16H6l4 4",
  SERVICE_RULES_AND_CADRE: "M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z",
  TENDER_AND_PROCUREMENT: "M9 3h6v3H9zM7 4H5v17h14V4h-2M9 12h6M9 16h4",
  POLICY_AND_REGULATION: "M12 3v18M7 21h10M4 7h16M7 7l-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z",
  COMMITTEE_AND_INQUIRY: "M9 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM2 21c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4.5a4 4 0 0 1 0 7M18 15.5c2.4.6 4 2.4 4 5.5",
  BANKING_AND_FINANCE: "M2 7h20v10H2zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5zM6 12h.01M18 12h.01",
  GENERAL_ADMINISTRATIVE: "M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3",
};

interface SvgProps { size?: number; style?: CSSProperties }

export function PathIcon({ path, size = 16, style }: SvgProps & { path: string }) {
  return (
    <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>
      <path d={path} />
    </svg>
  );
}

export function Icon({ name, ...rest }: SvgProps & { name: IconName }) {
  return <PathIcon path={PATHS[name]} {...rest} />;
}
