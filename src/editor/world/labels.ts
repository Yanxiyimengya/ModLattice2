import {locale} from '../../../electron/i18n';
import {worldZh as zh,worldEn as en} from '../../../electron/i18n/scene';
export const labels=()=>locale()==='zh-CN'?zh:en;
export const shortcuts={single:'V',select:'S',pick:'I',place:'B',paint:'P',erase:'X',line:'L',raise:'U',lower:'J',smooth:'M',flatten:'G'};
export const icons={
  single:'M4 3l5 17 3-7 7-3zM14 14l6 6',
  select:'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M8 9l4-2 4 2v6l-4 2-4-2zM8 9l4 2 4-2m-4 2v6',
  place:'M3 8l8-4 8 4-8 4zM3 8v9l8 4 5-2.5M11 12v9M19 8v4m-3 4h6m-3-3v6',
  paint:'M8 13l7-9q3-3 5 0t-1 5l-8 6M8 13c-5 0-3 5-6 7 5 2 10 0 9-5z',
  erase:'M3 15l10-11q1-1 3 0l5 5q1 1-1 3l-8 9H8zM8 10l8 7m-5 4h10',
  pick:'M14 5l5 5m-3-3 4-4m-7 3L4 15v3l-1 3 3-1h3l9-9M8 13l3 3',
  line:'M7 17 17 7M3 17h4v4H3zM17 3h4v4h-4z',
  raise:'M2 19h20L16 10l-4 5-3-3zM10 6l4-4 4 4m-4-4v8',
  lower:'M2 14l5 5 5-3 5 3 5-5M12 3v9M7 8l5 5 5-5',
  smooth:'M2 9q5-7 10-1t10-1M2 15q5-5 10-1t10-1M3 20h18',
  flatten:'M2 17l5-6h10l5 6M2 7h20M2 21h20',
};

export const stateKeys={mirror:'X',rotate:'R',remove:'Del'};
