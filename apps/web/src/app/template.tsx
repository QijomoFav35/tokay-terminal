/** Re-mounts on every navigation, so each page arrives with a short fade (CSS only, skipped under reduced motion). */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="pg-enter">{children}</div>;
}
