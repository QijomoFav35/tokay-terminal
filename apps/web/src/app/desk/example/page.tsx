import type { Metadata } from "next";
import { ExampleClient } from "./ExampleClient";
import "../desk.css";

export const metadata: Metadata = { title: "Sizing example (educational) · Tokay Terminal", robots: { index: false } };

/** A fixed-input educational example. Static: no market data, no quotes, no proofs. */
export default function SizingExamplePage() {
  return <ExampleClient />;
}
