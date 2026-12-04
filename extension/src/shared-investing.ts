/** Messages between the Investing.com page script, its bridge, the popup and the service worker. */
import type { Candle } from "./investing/capture";

export const INVESTING_SOURCE = "trend-investing";
export const INVESTING_PATH = "/api/v1/data/investing";
/** the API takes at most 50,000 candles a post; the service worker sends bigger sets in parts */
export const INVESTING_CHUNK = 20_000;

export type InvestingResult = {
  ok: boolean;
  message?: string;
  sent?: number; // candles posted
  changed?: number; // new or different in the app
  days?: string[]; // trading days that changed
  files?: string[]; // CSVs written, relative to backend/data
};

export type InvestingStatus = {
  captured: { name: string; interval: string; count: number; first: string; last: string }[];
  /** Nifty 50 5-minute candles ready to send */
  ready: number;
  last: InvestingResult | null;
};

export type InvestingMessage =
  | { source: typeof INVESTING_SOURCE; type: "hello" }
  | { source: typeof INVESTING_SOURCE; type: "send"; symbol: string; name: string; interval: string; bars: Candle[] }
  | { source: typeof INVESTING_SOURCE; type: "send-request" }
  | { source: typeof INVESTING_SOURCE; type: "status-request" }
  | { source: typeof INVESTING_SOURCE; type: "status"; status: InvestingStatus }
  | { source: typeof INVESTING_SOURCE; type: "result"; result: InvestingResult }
  | { source: typeof INVESTING_SOURCE; type: "send-failed"; result: InvestingResult };

export const INVESTING_TAB = /^https:\/\/([a-z0-9-]+\.)*investing\.com\//i;
