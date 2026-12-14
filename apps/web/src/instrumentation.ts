/** Starts the arena scheduler when the Node.js server boots (not during build). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.DISABLE_SCHEDULER === "1") return;
  const { startScheduler } = await import("./lib/arena");
  startScheduler();
}
