import { onePosition } from "@/lib/options-server";
import { CARD, brandCard, positionCard } from "@/lib/share-card";

export const size = CARD;
export const contentType = "image/png";
export const alt = "A Tokay options contract and its result";

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const p = await onePosition((await params).address).catch(() => null);
  return p ? positionCard(p) : brandCard("US stock options, 24/7 on Solana.", "The most you can lose is what you pay.");
}
