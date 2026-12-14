import type { Metadata } from "next";
import Desk from "./desk/page";

/**
 * Home is the trade desk. The research board lives at /markets; /desk stays
 * as an alias so existing links (including ?symbol=&size=&budget=) keep working.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tokay Terminal · trade desk" };
export default Desk;
