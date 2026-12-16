import { ArrowRightLeft, CircleDot, Flag, Minus, Plus } from "lucide-react";
import type { HappeningKind } from "../../core/types.ts";

export const HAPPENING: Record<HappeningKind, { label: string; icon: typeof Flag }> = {
  launch: { label: "Launched", icon: CircleDot },
  complete: { label: "Graduated", icon: Flag },
  migration: { label: "Moved to PumpSwap", icon: ArrowRightLeft },
  deposit: { label: "Liquidity added", icon: Plus },
  withdraw: { label: "Liquidity removed", icon: Minus },
};
