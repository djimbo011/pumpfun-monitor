import { formatChange, formatPercent, formatSol, plural, shortAddress } from "../format.ts";
import type { AlertRuleId, AlertRules, AlertScope, Watchlist } from "../settings.ts";
import type { AlertItem, TradeRow } from "../types.ts";
import { Ring } from "./ring.ts";
import type { PoolState, TokenState } from "./state.ts";
import { poolQuoteAt } from "./state.ts";

/**
 * Evaluates the alert rules. The engine calls it at the moments a rule can change its answer
 * (a trade, a launch, a migration, a pool update), so no rule scans every coin on a timer.
 */
export class Alerts {
  readonly log = new Ring<AlertItem>(200);
  private rules: AlertRules;
  private watchedTokens = new Set<string>();
  private wallets = new Map<string, string | null>();
  private readonly lastFired = new Map<string, number>();
  private fresh: AlertItem[] = [];
  private sequence = 0;

  constructor(rules: AlertRules, watchlist: Watchlist) {
    this.rules = rules;
    this.configure(rules, watchlist);
  }

  configure(rules: AlertRules, watchlist: Watchlist): void {
    this.rules = rules;
    this.watchedTokens = new Set(watchlist.tokens.map((t) => t.mint));
    this.wallets = new Map(watchlist.wallets.map((w) => [w.address, w.label?.trim() || null]));
  }

  /** Alerts raised since the last call, oldest first. */
  takeFresh(): AlertItem[] {
    const out = this.fresh;
    this.fresh = [];
    return out;
  }

  clear(): void {
    this.log.clear();
    this.fresh = [];
    this.lastFired.clear();
  }

  private inScope(scope: AlertScope, mint: string): boolean {
    return scope === "all" || this.watchedTokens.has(mint);
  }

  private fire(rule: AlertRuleId, token: TokenState | null, at: number, title: string, detail: string, signature: string | null, key?: string): void {
    const cooldownKey = `${rule}:${key ?? token?.mint ?? ""}`;
    const last = this.lastFired.get(cooldownKey);
    if (last !== undefined && at - last < this.rules.cooldownSeconds * 1000) return;
    this.lastFired.set(cooldownKey, at);
    if (this.lastFired.size > 5_000) {
      const cutoff = at - this.rules.cooldownSeconds * 1000;
      for (const [k, t] of this.lastFired) if (t < cutoff) this.lastFired.delete(k);
    }
    const item: AlertItem = {
      id: `a${++this.sequence}-${at}`,
      at,
      rule,
      mint: token?.mint ?? null,
      symbol: token?.symbol ?? null,
      title,
      detail,
      signature,
    };
    this.log.push(item);
    this.fresh.push(item);
  }

  onTrade(token: TokenState, trade: TradeRow, progressBefore: number, progressAfter: number, now: number): void {
    const { rules } = this;
    const value = trade.valueSol;
    const verb = trade.side === "buy" ? "bought" : "sold";

    if (rules.largeTrade.enabled && value !== null && value >= rules.largeTrade.minSol && this.inScope(rules.largeTrade.scope, token.mint)) {
      this.fire(
        "largeTrade",
        token,
        trade.at,
        trade.side === "buy" ? "Large buy" : "Large sell",
        `${formatSol(value)} ${verb} by ${trade.traderLabel ?? shortAddress(trade.trader)}`,
        trade.signature,
        trade.id,
      );
    }

    const walletLabel = this.wallets.get(trade.trader);
    if (rules.walletTrade.enabled && walletLabel !== undefined && (value ?? 0) >= rules.walletTrade.minSol) {
      this.fire(
        "walletTrade",
        token,
        trade.at,
        "Wallet trade",
        `${walletLabel ?? shortAddress(trade.trader)} ${verb} ${value === null ? "" : formatSol(value)}`.trim(),
        trade.signature,
        trade.id,
      );
    }

    if (rules.devSell.enabled && trade.isDev && trade.side === "sell" && this.inScope(rules.devSell.scope, token.mint)) {
      const { boughtCoins, soldCoins } = token.dev;
      const share = boughtCoins > 0 ? Math.min(1, soldCoins / boughtCoins) : null;
      const before = boughtCoins > 0 ? Math.min(1, (soldCoins - trade.coins) / boughtCoins) : null;
      const threshold = rules.devSell.minPercent / 100;
      if (share !== null && before !== null && share >= threshold && before < threshold) {
        this.fire("devSell", token, trade.at, "Dev sold", `Creator has sold ${formatPercent(share)} of the coins they bought`, trade.signature);
      }
    }

    if (rules.nearGraduation.enabled && token.phase === "curve" && this.inScope(rules.nearGraduation.scope, token.mint)) {
      const threshold = rules.nearGraduation.progress / 100;
      if (progressBefore < threshold && progressAfter >= threshold) {
        this.fire("nearGraduation", token, trade.at, "Near graduation", `Bonding curve at ${formatPercent(progressAfter)}`, trade.signature);
      }
    }

    if (rules.tradeBurst.enabled && this.inScope(rules.tradeBurst.scope, token.mint)) {
      const window = token.activity.last(now, rules.tradeBurst.windowSeconds * 1000);
      const count = window.buys + window.sells;
      if (count >= rules.tradeBurst.minTrades) {
        this.fire(
          "tradeBurst",
          token,
          trade.at,
          "Trade burst",
          `${plural(count, "trade")} in ${rules.tradeBurst.windowSeconds}s, ${plural(window.buys, "buy")}`,
          trade.signature,
        );
      }
    }

    if (rules.volumeSpike.enabled && this.inScope(rules.volumeSpike.scope, token.mint)) {
      this.checkVolumeSpike(token, trade, now);
    }
  }

  /**
   * Volume in the last window against the coin's own average per window over the baseline
   * period. Coins observed for less than two windows have no baseline and never trigger it.
   */
  private checkVolumeSpike(token: TokenState, trade: TradeRow, now: number): void {
    const rule = this.rules.volumeSpike;
    const windowMs = rule.windowSeconds * 1000;
    const recent = token.activity.last(now, windowMs);
    if (recent.volumeSol < rule.minSol) return;
    const firstAt = token.activity.firstAt ?? now;
    const baselineStart = Math.max(now - windowMs - rule.baselineMinutes * 60_000, firstAt);
    const baselineSpan = now - windowMs - baselineStart;
    if (baselineSpan < windowMs) return;
    const baseline = token.activity.between(baselineStart, now - windowMs);
    const perWindow = (baseline.volumeSol / baselineSpan) * windowMs;
    if (recent.volumeSol < perWindow * rule.multiple) return;
    const multiple = perWindow > 0 ? `${(recent.volumeSol / perWindow).toFixed(1)}× its recent average` : "after a quiet stretch";
    this.fire("volumeSpike", token, trade.at, "Volume spike", `${formatSol(recent.volumeSol)} in ${rule.windowSeconds}s, ${multiple}`, trade.signature);
  }

  onLaunch(token: TokenState, at: number): void {
    const rule = this.rules.launchMatch;
    if (!rule.enabled) return;
    const text = `${token.name ?? ""} ${token.symbol ?? ""}`.toLowerCase();
    const keyword = rule.keywords.find((k) => text.includes(k.toLowerCase().trim()));
    const creatorLabel = token.creator ? this.wallets.get(token.creator) : undefined;
    if (keyword) {
      this.fire("launchMatch", token, at, "Launch match", `Name matches "${keyword.trim()}"`, token.launchSignature);
    } else if (rule.watchedCreators && token.creator && creatorLabel !== undefined) {
      this.fire("launchMatch", token, at, "Launch by watched wallet", `Created by ${creatorLabel ?? shortAddress(token.creator)}`, token.launchSignature);
    }
  }

  onMigration(token: TokenState, at: number, liquiditySol: number | null, signature: string | null): void {
    const rule = this.rules.migration;
    if (!rule.enabled || !this.inScope(rule.scope, token.mint)) return;
    const detail = liquiditySol === null ? "Moved to a PumpSwap pool" : `PumpSwap pool opened with ${formatSol(liquiditySol)} of liquidity`;
    this.fire("migration", token, at, "Migrated", detail, signature);
  }

  onPoolUpdate(token: TokenState, pool: PoolState, at: number, signature: string | null): void {
    const rule = this.rules.liquidityDrop;
    if (!rule.enabled || !this.inScope(rule.scope, token.mint)) return;
    const before = poolQuoteAt(pool, at - rule.windowMinutes * 60_000);
    if (before === null || before <= 0) return;
    const change = pool.quote / before - 1;
    if (change <= -rule.percent / 100) {
      this.fire("liquidityDrop", token, at, "Liquidity drop", `Pool liquidity ${formatChange(change)} in ${rule.windowMinutes} min`, signature);
    }
  }
}
