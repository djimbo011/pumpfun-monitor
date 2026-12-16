import type { AlertRuleId } from "../../core/settings.ts";

export const RULE_LABEL: Record<AlertRuleId, string> = {
  volumeSpike: "Volume spike",
  tradeBurst: "Trade burst",
  largeTrade: "Large trade",
  devSell: "Dev selling",
  nearGraduation: "Near graduation",
  migration: "Migration",
  liquidityDrop: "Liquidity drop",
  walletTrade: "Watched wallet",
  launchMatch: "Launch match",
};
