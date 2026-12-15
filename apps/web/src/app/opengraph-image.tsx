import { CARD, brandCard } from "@/lib/share-card";

export const size = CARD;
export const contentType = "image/png";
export const alt = "Tokay: US stock options, 24/7 on Solana";

export default function Image() {
  return brandCard("US stock options, 24/7 on Solana.", "Calls and puts on NVIDIA, Tesla and nine more. The most you can lose is what you pay.");
}
